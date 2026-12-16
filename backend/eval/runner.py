"""Programmatic evaluation runner and CLI for AgentFlow."""

import argparse
import asyncio
from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any, Sequence

from .datasets import DATASET_VERSION, EVAL_CAPABILITIES
from .evaluators import run_live_evaluation, run_offline_evaluation
from .metrics import accuracy


def aggregate_report(
    *,
    raw_result: dict[str, Any],
    capabilities: Sequence[str],
) -> dict[str, Any]:
    sections: list[dict[str, Any]] = raw_result["sections"]
    total_cases = sum(int(sec["totalCases"]) for sec in sections)
    passed_cases = sum(int(sec["passedCases"]) for sec in sections)
    failed_cases = sum(int(sec["failedCases"]) for sec in sections)
    timeout_count = sum(int(sec.get("timeoutCount", 0)) for sec in sections)
    error_count = sum(int(sec.get("errorCount", 0)) for sec in sections)

    failures = [
        {"capability": sec["capability"], **case}
        for sec in sections
        for case in sec["cases"]
        if not case.get("passed")
    ]

    return {
        "datasetVersion": DATASET_VERSION,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "mode": raw_result["mode"],
        "selectedCapabilities": list(capabilities),
        "liveBudget": raw_result["liveBudget"],
        "summary": {
            "totalCases": total_cases,
            "passedCases": passed_cases,
            "failedCases": failed_cases,
            "passRate": accuracy(passed_cases, total_cases),
            "timeoutCount": timeout_count,
            "errorCount": error_count,
            "timeoutRate": accuracy(timeout_count, total_cases),
            "errorRate": accuracy(error_count, total_cases),
        },
        "overallLatency": raw_result["overallLatency"],
        "sections": sections,
        "failures": failures,
    }


def format_markdown_report(report: dict[str, Any]) -> str:
    summary = report["summary"]
    latency = report["overallLatency"]
    lines = [
        "# AgentFlow Evaluation Report",
        "",
        f"- **Mode**: `{report['mode']}`",
        f"- **Dataset Version**: `{report['datasetVersion']}`",
        f"- **Generated At**: `{report['generatedAt']}`",
        f"- **Pass Rate**: `{summary['passedCases']}/{summary['totalCases']}` (`{summary['passRate']}`)",
        f"- **Timeouts / Errors**: `{summary['timeoutCount']}` / `{summary['errorCount']}`",
    ]
    if latency["status"] == "measured":
        sample_note = (
            " (small-sample smoke telemetry only; not a statistical benchmark)"
            if latency["sampleCount"] < 20
            else ""
        )
        lines.append(
            f"- **Measured Latency (ms)**: avg=`{latency['avgMs']}`, median=`{latency['medianMs']}`, p95=`{latency['p95Ms']}` (n={latency['sampleCount']}){sample_note}"
        )
    else:
        lines.append(
            "- **Measured Latency**: `unavailable` (offline deterministic mocks verify code logic/contracts, not live AI quality or timing)"
        )

    lines.extend(
        [
            "",
            "## Capability Results",
            "",
            "| Capability | Passed | Total | Pass Rate | Errors | Timeouts | Key Metric |",
            "|---|---|---|---|---|---|---|",
        ]
    )

    for sec in report["sections"]:
        extra = "-"
        if "mrr" in sec and sec["mrr"] is not None:
            extra = f"P@1={sec.get('meanPrecisionAt1')}, R@1={sec.get('meanRecallAt1')}, MRR={sec['mrr']}"
        elif "meanFieldAccuracy" in sec and sec["meanFieldAccuracy"] is not None:
            extra = f"fieldAcc={sec['meanFieldAccuracy']}"
        elif "citationValidityRate" in sec and sec["citationValidityRate"] is not None:
            extra = f"citationValid={sec['citationValidityRate']}"
        elif "branchAccuracy" in sec and sec["branchAccuracy"] is not None:
            extra = f"branchAcc={sec['branchAccuracy']}"

        lines.append(
            f"| `{sec['capability']}` | {sec['passedCases']} | {sec['totalCases']} | {sec['accuracy']} | "
            f"{sec.get('errorCount', 0)} | {sec.get('timeoutCount', 0)} | {extra} |"
        )

    if report["failures"]:
        lines.extend(["", "## Failures", ""])
        for failure in report["failures"]:
            lines.append(f"- `{failure['capability']}` / `{failure['id']}`: failed")

    return "\n".join(lines) + "\n"


async def run_evaluation(
    *,
    mode: str = "offline",
    capabilities: Sequence[str] | None = None,
    max_live_requests: int = 12,
    output_dir: str | Path | None = None,
) -> dict[str, Any]:
    selected = list(capabilities) if capabilities else list(EVAL_CAPABILITIES)
    unknown = [c for c in selected if c not in EVAL_CAPABILITIES]
    if unknown:
        raise ValueError(f"Unknown capabilities: {', '.join(unknown)}")

    if mode == "offline":
        raw_result = await run_offline_evaluation(selected)
    elif mode == "live":
        raw_result = await run_live_evaluation(selected, max_live_requests=max_live_requests)
    else:
        raise ValueError('Evaluation mode must be "offline" or "live".')

    report = aggregate_report(raw_result=raw_result, capabilities=selected)

    if output_dir is not None:
        out_path = Path(output_dir)
        out_path.mkdir(parents=True, exist_ok=True)
        json_file = out_path / f"eval_{mode}_latest.json"
        md_file = out_path / f"eval_{mode}_latest.md"
        json_file.write_text(json.dumps(report, indent=2), encoding="utf-8")
        md_file.write_text(format_markdown_report(report), encoding="utf-8")
        report["artifacts"] = {
            "json": str(json_file),
            "markdown": str(md_file),
        }

    return report


def _parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run AgentFlow evaluation suite.")
    parser.add_argument(
        "--mode",
        choices=["offline", "live"],
        default="offline",
        help="Evaluation mode: deterministic offline mocks or opt-in live Gemini requests.",
    )
    parser.add_argument(
        "--capability",
        action="append",
        dest="capabilities",
        help="Optional capability filter (repeatable or comma-separated). Defaults to all.",
    )
    parser.add_argument(
        "--max-live-requests",
        type=int,
        default=12,
        help="Hard cap on Gemini provider calls when running in live mode.",
    )
    parser.add_argument(
        "--output-dir",
        default="eval/reports",
        help="Directory to write JSON and Markdown evaluation reports.",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = _parse_args(argv)
    capabilities: list[str] | None = None
    if args.capabilities:
        capabilities = [
            item.strip()
            for raw in args.capabilities
            for item in raw.split(",")
            if item.strip()
        ]

    report = asyncio.run(
        run_evaluation(
            mode=args.mode,
            capabilities=capabilities,
            max_live_requests=args.max_live_requests,
            output_dir=args.output_dir,
        )
    )
    print(format_markdown_report(report))
    return 0 if report["summary"]["failedCases"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
