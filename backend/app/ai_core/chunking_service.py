from dataclasses import dataclass
import math
from typing import Any
from .errors import ChunkingServiceError

DEFAULT_CHUNK_SIZE = 1_000
DEFAULT_CHUNK_OVERLAP = 200
MAX_CHUNKING_INPUT_LENGTH = 500_000
MAX_CHUNK_SIZE = 20_000
MAX_CHUNK_COUNT = 2_000


@dataclass(frozen=True)
class TextChunk:
    """Represents a chunk sliced with inclusive start_index and exclusive end_index."""

    id: int
    text: str
    start_index: int
    end_index: int
    character_count: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "text": self.text,
            "startIndex": self.start_index,
            "endIndex": self.end_index,
            "characterCount": self.character_count,
        }


def _is_strict_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _validate_chunk_options(
    chunk_size: int | None, overlap: int | None
) -> tuple[int, int]:
    resolved_size = DEFAULT_CHUNK_SIZE if chunk_size is None else chunk_size
    resolved_overlap = DEFAULT_CHUNK_OVERLAP if overlap is None else overlap

    if not _is_strict_int(resolved_size) or resolved_size <= 0:
        raise ChunkingServiceError(
            'Parameter "chunkSize" must be a positive integer.',
            400,
            "INVALID_CHUNK_OPTIONS",
        )

    if resolved_size > MAX_CHUNK_SIZE:
        raise ChunkingServiceError(
            f'Parameter "chunkSize" cannot exceed {MAX_CHUNK_SIZE} characters.',
            400,
            "INVALID_CHUNK_OPTIONS",
        )

    if not _is_strict_int(resolved_overlap) or resolved_overlap < 0:
        raise ChunkingServiceError(
            'Parameter "overlap" must be a non-negative integer.',
            400,
            "INVALID_CHUNK_OPTIONS",
        )

    if resolved_overlap >= resolved_size:
        raise ChunkingServiceError(
            f'Parameter "overlap" ({resolved_overlap}) must be smaller than "chunkSize" ({resolved_size}).',
            400,
            "INVALID_CHUNK_OPTIONS",
        )

    return resolved_size, resolved_overlap


def chunk_text(
    text: str,
    chunk_size: int | None = None,
    overlap: int | None = None,
) -> list[TextChunk]:
    """Splits text into overlapping windows using exclusive end_index values."""
    if not isinstance(text, str):
        raise ChunkingServiceError(
            'Parameter "text" must be a non-empty string.',
            400,
            "INVALID_CHUNKING_INPUT",
        )

    normalized = text.strip()
    if not normalized:
        raise ChunkingServiceError(
            'Parameter "text" cannot be empty.',
            400,
            "INVALID_CHUNKING_INPUT",
        )

    if len(normalized) > MAX_CHUNKING_INPUT_LENGTH:
        raise ChunkingServiceError(
            f"Input text exceeds maximum length of {MAX_CHUNKING_INPUT_LENGTH} characters.",
            400,
            "CHUNKING_LIMIT_EXCEEDED",
        )

    resolved_size, resolved_overlap = _validate_chunk_options(chunk_size, overlap)
    total_length = len(normalized)

    if total_length <= resolved_size:
        return [
            TextChunk(
                id=1,
                text=normalized,
                start_index=0,
                end_index=total_length,
                character_count=total_length,
            )
        ]

    step = resolved_size - resolved_overlap
    estimated_chunks = 1 + math.ceil((total_length - resolved_size) / step)
    if estimated_chunks > MAX_CHUNK_COUNT:
        raise ChunkingServiceError(
            f'Chunking would produce {estimated_chunks} chunks, exceeding the limit of {MAX_CHUNK_COUNT}. Increase "chunkSize" or reduce input size.',
            400,
            "CHUNKING_LIMIT_EXCEEDED",
        )

    chunks: list[TextChunk] = []
    start_index = 0

    while start_index < total_length:
        end_index = min(start_index + resolved_size, total_length)
        chunk_slice = normalized[start_index:end_index]

        if chunk_slice:
            chunks.append(
                TextChunk(
                    id=len(chunks) + 1,
                    text=chunk_slice,
                    start_index=start_index,
                    end_index=end_index,
                    character_count=len(chunk_slice),
                )
            )

        if end_index >= total_length:
            break

        start_index += step

    return chunks

