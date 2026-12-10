from copy import deepcopy
import re
from typing import Any, Callable

# Matches bracketed formal citation attempts like [Source 1], [Source 1, Source 2], or malformed [Source foo].
_BRACKETED_CITATION_ATTEMPT_RE = re.compile(r"\[\s*sources?\b[^\]]*\]", re.IGNORECASE)
_STRICT_BRACKET_INNER_RE = re.compile(
    r"^\s*sources?\s+\d+(?:\s*,\s*(?:sources?\s+)?\d+)*\s*$",
    re.IGNORECASE,
)
_SINGLE_SOURCE_LABEL_RE = re.compile(r"^\s*sources?\s+(\d+)\s*$", re.IGNORECASE)
_DIGIT_RE = re.compile(r"\d+")
KB_TRACE_TOOL_NAMES = frozenset({"ask_knowledge_base", "search_knowledge_base"})


def parse_formal_citations(
    answer: str,
    valid_source_ids: set[int],
    *,
    error_factory: Callable[[str], Exception],
) -> list[int]:
    """Parses and validates formal [Source N] bracketed citations without matching free prose."""
    cited_ids: list[int] = []
    seen_cited: set[int] = set()

    for match in _BRACKETED_CITATION_ATTEMPT_RE.finditer(answer):
        full_bracket = match.group(0)
        inner = full_bracket[1:-1]
        if not _STRICT_BRACKET_INNER_RE.match(inner):
            raise error_factory(
                f"Generated answer contained an unrecognized source citation: {full_bracket}"
            )
        for raw_num in _DIGIT_RE.findall(inner):
            src_id = int(raw_num)
            if src_id not in valid_source_ids:
                raise error_factory(
                    f"Generated answer referenced unknown source [Source {src_id}]."
                )
            if src_id not in seen_cited:
                seen_cited.add(src_id)
                cited_ids.append(src_id)

    return cited_ids


def remap_formal_citations_in_text(text: str, local_to_global: dict[int, int]) -> str:
    """Remaps formal [Source N] tags in model-generated text using an exact ID mapping."""
    if not text or not local_to_global:
        return text

    def _replace_bracket(match: re.Match[str]) -> str:
        full_bracket = match.group(0)
        inner = full_bracket[1:-1]
        if not _STRICT_BRACKET_INNER_RE.match(inner):
            return full_bracket
        remapped_refs: list[str] = []
        for raw_num in _DIGIT_RE.findall(inner):
            local_id = int(raw_num)
            mapped_id = local_to_global.get(local_id, local_id)
            remapped_refs.append(f"Source {mapped_id}")
        return "[" + ", ".join(remapped_refs) + "]"

    return _BRACKETED_CITATION_ATTEMPT_RE.sub(_replace_bracket, text)


def stable_chunk_identity_key(item: dict[str, Any]) -> str | None:
    """Computes a deterministic chunk identity key independent of local citation numbering."""
    chunk_id = item.get("chunkId")
    if chunk_id is not None and str(chunk_id).strip():
        return f"chunk:{str(chunk_id).strip()}"

    doc_id = item.get("documentId")
    chunk_idx = item.get("chunkIndex")
    if doc_id is not None and str(doc_id).strip() and chunk_idx is not None:
        return f"doc:{str(doc_id).strip()}:idx:{chunk_idx}"

    filename = item.get("filename")
    if filename is not None and str(filename).strip() and chunk_idx is not None:
        return f"file:{str(filename).strip()}:idx:{chunk_idx}"

    return None


class SourceCitationTracker:
    """Per-execution source deduplication and collision-free citation allocator."""

    def __init__(self) -> None:
        self._entries: dict[str, dict[str, Any]] = {}
        self._order: list[str] = []
        self._next_id = 1

    @property
    def has_sources(self) -> bool:
        return len(self._order) > 0

    @property
    def valid_citation_ids(self) -> set[int]:
        return {int(self._entries[key]["citationId"]) for key in self._order}

    def register(
        self,
        item: dict[str, Any],
        *,
        cited: bool = False,
        fallback_key: str | None = None,
    ) -> dict[str, Any]:
        """Registers a retrieved chunk or reuses its existing execution-scoped citation ID."""
        key = stable_chunk_identity_key(item) or fallback_key
        if not key:
            key = f"anon:{self._next_id}"

        existing = self._entries.get(key)
        score = item.get("score")
        if existing is None:
            cid = self._next_id
            self._next_id += 1
            entry = {
                "citationId": cid,
                "reference": f"[Source {cid}]",
                "chunkId": item.get("chunkId"),
                "documentId": item.get("documentId"),
                "filename": item.get("filename"),
                "chunkIndex": item.get("chunkIndex"),
                "score": score,
                "cited": bool(cited),
            }
            self._entries[key] = entry
            self._order.append(key)
            return entry

        # Preserve previously True cited flag and keep highest similarity score.
        existing["cited"] = bool(existing["cited"]) or bool(cited)
        if score is not None and (existing["score"] is None or score > existing["score"]):
            existing["score"] = score
        if existing.get("filename") is None and item.get("filename") is not None:
            existing["filename"] = item.get("filename")
        if existing.get("documentId") is None and item.get("documentId") is not None:
            existing["documentId"] = item.get("documentId")
        if existing.get("chunkId") is None and item.get("chunkId") is not None:
            existing["chunkId"] = item.get("chunkId")
        if existing.get("chunkIndex") is None and item.get("chunkIndex") is not None:
            existing["chunkIndex"] = item.get("chunkIndex")
        return existing

    def finalize(
        self,
        *,
        cited_ids_override: set[int] | None = None,
        cited_order: list[int] | None = None,
    ) -> tuple[list[dict[str, Any]], list[str]]:
        """Builds serialized sources and sourceReferences for API responses."""
        sources: list[dict[str, Any]] = []
        id_to_ref: dict[int, str] = {}
        cited_refs: list[str] = []

        for key in self._order:
            entry = self._entries[key]
            cid = int(entry["citationId"])
            ref = str(entry["reference"])
            id_to_ref[cid] = ref
            is_cited = (
                cid in cited_ids_override
                if cited_ids_override is not None
                else bool(entry["cited"])
            )
            sources.append(
                {
                    "chunkId": entry["chunkId"],
                    "documentId": entry["documentId"],
                    "filename": entry["filename"],
                    "chunkIndex": entry["chunkIndex"],
                    "score": entry["score"],
                    "reference": ref,
                    "cited": is_cited,
                }
            )
            if cited_order is None and is_cited:
                cited_refs.append(ref)

        if cited_order is not None:
            seen: set[int] = set()
            for cid in cited_order:
                if cid in id_to_ref and cid not in seen:
                    seen.add(cid)
                    cited_refs.append(id_to_ref[cid])

        return sources, cited_refs


def extract_local_source_id(item: dict[str, Any], fallback_idx: int) -> int | None:
    """Extracts a local positive source ID from a source item's id or formal reference field."""
    raw_id = item.get("id")
    if isinstance(raw_id, int) and not isinstance(raw_id, bool) and raw_id > 0:
        return raw_id
    raw_ref = item.get("reference")
    if isinstance(raw_ref, str):
        label_match = re.search(r"\bsources?\s+(\d+)\b", raw_ref, re.IGNORECASE)
        if label_match:
            return int(label_match.group(1))
        digits = _DIGIT_RE.findall(raw_ref)
        if digits:
            return int(digits[0])
    return fallback_idx if fallback_idx > 0 else None


def _remap_reference_label(label: str, local_to_global: dict[int, int]) -> str:
    """Remaps a formal reference label like '[Source 1]' or 'Source 1' without cascading."""
    if not local_to_global:
        return label
    remapped = remap_formal_citations_in_text(label, local_to_global)
    if remapped != label:
        return remapped
    match = _SINGLE_SOURCE_LABEL_RE.match(label)
    if match:
        local_id = int(match.group(1))
        mapped_id = local_to_global.get(local_id, local_id)
        return f"Source {mapped_id}"
    return label


def _remap_citation_mapping(
    raw_mapping: Any,
    local_to_global: dict[int, int],
    *,
    chunk_key_to_entry: dict[str, dict[str, Any]] | None = None,
) -> Any:
    """Remaps citationMapping entries (list of dicts or dict) without mutating or cascading."""
    if isinstance(raw_mapping, list):
        remapped_list: list[Any] = []
        for entry in raw_mapping:
            if not isinstance(entry, dict):
                remapped_list.append(deepcopy(entry))
                continue
            item = deepcopy(entry)
            matched_global: dict[str, Any] | None = None
            if chunk_key_to_entry:
                ckey = stable_chunk_identity_key(item)
                if ckey and ckey in chunk_key_to_entry:
                    matched_global = chunk_key_to_entry[ckey]
            if matched_global is not None:
                global_id = int(matched_global["citationId"])
                item["reference"] = matched_global["reference"]
                if "id" in item:
                    item["id"] = global_id
            else:
                local_id = extract_local_source_id(item, 0)
                if local_id is not None and local_id in local_to_global:
                    global_id = local_to_global[local_id]
                    if "reference" in item:
                        item["reference"] = f"[Source {global_id}]"
                    if "id" in item:
                        item["id"] = global_id
                elif isinstance(item.get("reference"), str):
                    item["reference"] = _remap_reference_label(
                        item["reference"], local_to_global
                    )
            remapped_list.append(item)
        return remapped_list

    if isinstance(raw_mapping, dict):
        remapped_dict: dict[str, Any] = {}
        for k, v in raw_mapping.items():
            key_str = str(k)
            new_key = _remap_reference_label(key_str, local_to_global)
            if isinstance(v, dict):
                val_copy = deepcopy(v)
                ckey = stable_chunk_identity_key(val_copy)
                matched = chunk_key_to_entry.get(ckey) if (chunk_key_to_entry and ckey) else None
                if matched is not None:
                    if "reference" in val_copy:
                        val_copy["reference"] = matched["reference"]
                    if "id" in val_copy:
                        val_copy["id"] = int(matched["citationId"])
                else:
                    local_id = extract_local_source_id(val_copy, 0)
                    if local_id is not None and local_id in local_to_global:
                        gid = local_to_global[local_id]
                        if "reference" in val_copy:
                            val_copy["reference"] = f"[Source {gid}]"
                        if "id" in val_copy:
                            val_copy["id"] = gid
                remapped_dict[new_key] = val_copy
            else:
                remapped_dict[new_key] = deepcopy(v)
        return remapped_dict

    return deepcopy(raw_mapping)


def _remap_source_refs_list(
    raw_refs: list[Any], local_to_global: dict[int, int]
) -> list[str]:
    remapped = [_remap_reference_label(str(ref), local_to_global) for ref in raw_refs]
    return list(dict.fromkeys(remapped))


def remap_kb_tool_output(
    tool_name: str,
    tool_output: dict[str, Any],
    tracker: SourceCitationTracker,
    *,
    preserve_cited_flags: bool,
    add_citation_mapping: bool,
) -> dict[str, Any]:
    """Registers KB tool chunks in tracker and returns a non-mutated, remapped output dict."""
    if not isinstance(tool_output, dict):
        return tool_output

    if tool_name == "search_knowledge_base":
        raw_results = tool_output.get("results")
        if not isinstance(raw_results, list):
            return tool_output
        remapped = deepcopy(tool_output)
        local_to_global: dict[int, int] = {}
        chunk_key_to_entry: dict[str, dict[str, Any]] = {}
        citation_mapping: list[dict[str, Any]] = []
        remapped_hits: list[Any] = []

        for idx, item in enumerate(remapped.get("results") or [], start=1):
            if not isinstance(item, dict):
                remapped_hits.append(item)
                continue
            local_id = extract_local_source_id(item, idx)
            is_cited = bool(item.get("cited", False)) if preserve_cited_flags else False
            entry = tracker.register(
                item,
                cited=is_cited,
                fallback_key=f"search:{idx}:{str(item.get('text', ''))[:60]}",
            )
            global_id = int(entry["citationId"])
            if local_id is not None:
                local_to_global[local_id] = global_id
            ckey = stable_chunk_identity_key(item)
            if ckey:
                chunk_key_to_entry[ckey] = entry
            if "id" in item:
                item["id"] = global_id
            item["reference"] = entry["reference"]
            remapped_hits.append(item)
            citation_mapping.append(
                {
                    "reference": entry["reference"],
                    "chunkId": entry["chunkId"],
                    "filename": entry["filename"],
                    "chunkIndex": entry["chunkIndex"],
                    "score": entry["score"],
                }
            )

        remapped["results"] = remapped_hits
        if isinstance(remapped.get("sourceReferences"), list):
            remapped["sourceReferences"] = _remap_source_refs_list(
                remapped["sourceReferences"], local_to_global
            )
        if "citationMapping" in remapped:
            remapped["citationMapping"] = _remap_citation_mapping(
                remapped["citationMapping"],
                local_to_global,
                chunk_key_to_entry=chunk_key_to_entry,
            )
        elif add_citation_mapping and citation_mapping:
            remapped["citationMapping"] = citation_mapping
        return remapped

    if tool_name == "ask_knowledge_base":
        raw_sources = tool_output.get("sources")
        if not isinstance(raw_sources, list):
            return tool_output
        remapped = deepcopy(tool_output)
        cited_refs = {str(ref) for ref in (remapped.get("sourceReferences") or [])}
        local_to_global = {}
        chunk_key_to_entry = {}
        citation_mapping = []
        remapped_sources: list[Any] = []

        for idx, item in enumerate(remapped.get("sources") or [], start=1):
            if not isinstance(item, dict):
                remapped_sources.append(item)
                continue
            local_id = extract_local_source_id(item, idx)
            ref_matched = (item.get("reference") in cited_refs) or (
                local_id is not None and f"[Source {local_id}]" in cited_refs
            )
            is_cited = (
                (bool(item["cited"]) if "cited" in item else ref_matched)
                if preserve_cited_flags
                else False
            )
            entry = tracker.register(
                item,
                cited=is_cited,
                fallback_key=f"ask:{idx}:{str(item.get('text', ''))[:60]}",
            )
            global_id = int(entry["citationId"])
            if local_id is not None:
                local_to_global[local_id] = global_id
            ckey = stable_chunk_identity_key(item)
            if ckey:
                chunk_key_to_entry[ckey] = entry
            item["id"] = global_id
            item["reference"] = entry["reference"]
            remapped_sources.append(item)
            citation_mapping.append(
                {
                    "reference": entry["reference"],
                    "chunkId": entry["chunkId"],
                    "filename": entry["filename"],
                    "chunkIndex": entry["chunkIndex"],
                    "score": entry["score"],
                }
            )

        remapped["sources"] = remapped_sources
        if isinstance(remapped.get("answer"), str):
            remapped["answer"] = remap_formal_citations_in_text(
                remapped["answer"], local_to_global
            )
        if isinstance(remapped.get("sourceReferences"), list):
            remapped["sourceReferences"] = _remap_source_refs_list(
                remapped["sourceReferences"], local_to_global
            )
        if "citationMapping" in remapped:
            remapped["citationMapping"] = _remap_citation_mapping(
                remapped["citationMapping"],
                local_to_global,
                chunk_key_to_entry=chunk_key_to_entry,
            )
        elif add_citation_mapping and citation_mapping:
            remapped["citationMapping"] = citation_mapping
        return remapped

    return tool_output


def remap_agent_output(
    agent_result: dict[str, Any],
    tracker: SourceCitationTracker,
) -> dict[str, Any]:
    """Remaps a completed or partial agent result into the workflow-wide citation namespace."""
    if not isinstance(agent_result, dict):
        return agent_result

    remapped = deepcopy(agent_result)
    is_completed = remapped.get("status") == "completed"
    cited_refs = {str(ref) for ref in (remapped.get("sourceReferences") or [])}
    local_to_global: dict[int, int] = {}
    chunk_key_to_entry: dict[str, dict[str, Any]] = {}

    raw_sources = remapped.get("sources")
    if isinstance(raw_sources, list):
        for idx, item in enumerate(raw_sources, start=1):
            if not isinstance(item, dict):
                continue
            local_id = extract_local_source_id(item, idx)
            ref_matched = (item.get("reference") in cited_refs) or (
                local_id is not None and f"[Source {local_id}]" in cited_refs
            )
            item_cited = bool(item["cited"]) if "cited" in item else ref_matched
            is_cited = item_cited and is_completed
            entry = tracker.register(
                item,
                cited=is_cited,
                fallback_key=f"agent:{idx}:{item.get('chunkId') or item.get('filename') or ''}",
            )
            global_id = int(entry["citationId"])
            if local_id is not None:
                local_to_global[local_id] = global_id
            ckey = stable_chunk_identity_key(item)
            if ckey:
                chunk_key_to_entry[ckey] = entry
            if "id" in item:
                item["id"] = global_id
            item["reference"] = entry["reference"]
            if "cited" in item and not is_completed:
                item["cited"] = False

    if is_completed:
        if isinstance(remapped.get("answer"), str) and local_to_global:
            remapped["answer"] = remap_formal_citations_in_text(
                remapped["answer"], local_to_global
            )
        if isinstance(remapped.get("sourceReferences"), list):
            remapped["sourceReferences"] = _remap_source_refs_list(
                remapped["sourceReferences"], local_to_global
            )
    else:
        if isinstance(remapped.get("sourceReferences"), list):
            remapped["sourceReferences"] = []

    if "citationMapping" in remapped:
        remapped["citationMapping"] = _remap_citation_mapping(
            remapped["citationMapping"],
            local_to_global,
            chunk_key_to_entry=chunk_key_to_entry,
        )

    raw_trace = remapped.get("trace")
    if isinstance(raw_trace, list) and local_to_global:
        for step in raw_trace:
            if (
                isinstance(step, dict)
                and step.get("toolName") in KB_TRACE_TOOL_NAMES
                and isinstance(step.get("resultSummary"), str)
            ):
                step["resultSummary"] = remap_formal_citations_in_text(
                    step["resultSummary"], local_to_global
                )

    return remapped


def remap_agent_team_output(
    team_result: dict[str, Any],
    tracker: SourceCitationTracker,
) -> dict[str, Any]:
    """Remaps a completed or partial agent-team result into the workflow citation namespace."""
    if not isinstance(team_result, dict):
        return team_result

    remapped = deepcopy(team_result)
    is_completed = remapped.get("status") == "completed"
    cited_refs = {str(ref) for ref in (remapped.get("sourceReferences") or [])}
    local_to_global: dict[int, int] = {}
    chunk_key_to_entry: dict[str, dict[str, Any]] = {}

    raw_sources = remapped.get("sources")
    if isinstance(raw_sources, list):
        for idx, item in enumerate(raw_sources, start=1):
            if not isinstance(item, dict):
                continue
            local_id = extract_local_source_id(item, idx)
            ref_matched = (item.get("reference") in cited_refs) or (
                local_id is not None and f"[Source {local_id}]" in cited_refs
            )
            item_cited = bool(item["cited"]) if "cited" in item else ref_matched
            is_cited = item_cited and is_completed
            entry = tracker.register(
                item,
                cited=is_cited,
                fallback_key=f"team:{idx}:{item.get('chunkId') or item.get('filename') or ''}",
            )
            global_id = int(entry["citationId"])
            if local_id is not None:
                local_to_global[local_id] = global_id
            ckey = stable_chunk_identity_key(item)
            if ckey:
                chunk_key_to_entry[ckey] = entry
            if "id" in item:
                item["id"] = global_id
            item["reference"] = entry["reference"]
            if "cited" in item and not is_completed:
                item["cited"] = False

    if is_completed:
        if isinstance(remapped.get("finalAnswer"), str) and local_to_global:
            remapped["finalAnswer"] = remap_formal_citations_in_text(
                remapped["finalAnswer"], local_to_global
            )
        if isinstance(remapped.get("sourceReferences"), list):
            remapped["sourceReferences"] = _remap_source_refs_list(
                remapped["sourceReferences"], local_to_global
            )
    else:
        if isinstance(remapped.get("sourceReferences"), list):
            remapped["sourceReferences"] = []

    raw_members = remapped.get("agentResults")
    if isinstance(raw_members, list) and local_to_global:
        for member in raw_members:
            if not isinstance(member, dict):
                continue
            if isinstance(member.get("answer"), str):
                member["answer"] = remap_formal_citations_in_text(
                    member["answer"], local_to_global
                )
            if isinstance(member.get("sourceReferences"), list):
                member["sourceReferences"] = _remap_source_refs_list(
                    member["sourceReferences"], local_to_global
                )
            if isinstance(member.get("sources"), list):
                for src in member["sources"]:
                    if not isinstance(src, dict):
                        continue
                    ckey = stable_chunk_identity_key(src)
                    matched = chunk_key_to_entry.get(ckey) if ckey else None
                    if matched is not None:
                        src["reference"] = matched["reference"]
                        if "id" in src:
                            src["id"] = int(matched["citationId"])
                    else:
                        lid = extract_local_source_id(src, 0)
                        if lid is not None and lid in local_to_global:
                            gid = local_to_global[lid]
                            src["reference"] = f"[Source {gid}]"
                            if "id" in src:
                                src["id"] = gid
            if isinstance(member.get("trace"), list):
                for step in member["trace"]:
                    if (
                        isinstance(step, dict)
                        and step.get("toolName") in KB_TRACE_TOOL_NAMES
                        and isinstance(step.get("resultSummary"), str)
                    ):
                        step["resultSummary"] = remap_formal_citations_in_text(
                            step["resultSummary"], local_to_global
                        )

    return remapped
