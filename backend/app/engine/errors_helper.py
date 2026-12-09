"""Shared security constants for engine modules."""

UNSAFE_SEGMENT_NAMES = frozenset(
    {
        "__proto__",
        "constructor",
        "prototype",
        "__class__",
        "__dict__",
        "__globals__",
        "__builtins__",
        "__import__",
    }
)
