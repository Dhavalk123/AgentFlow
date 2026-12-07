import pytest
from app.ai_core.chunking_service import (
    DEFAULT_CHUNK_OVERLAP,
    DEFAULT_CHUNK_SIZE,
    MAX_CHUNK_COUNT,
    MAX_CHUNKING_INPUT_LENGTH,
    chunk_text,
)
from app.ai_core.errors import ChunkingServiceError


def test_single_chunk_when_shorter_or_equal() -> None:
    short = "AgentFlow processes documents cleanly."
    chunks = chunk_text(short)
    assert len(chunks) == 1
    assert chunks[0].id == 1
    assert chunks[0].text == short
    assert chunks[0].start_index == 0
    assert chunks[0].end_index == len(short)
    assert chunks[0].character_count == len(short)

    exact = "a" * 50
    exact_chunks = chunk_text(exact, chunk_size=50, overlap=10)
    assert len(exact_chunks) == 1
    assert exact_chunks[0].end_index == 50


def test_splits_without_overlap() -> None:
    chunks = chunk_text("0123456789abcdefghij", chunk_size=10, overlap=0)
    assert len(chunks) == 2
    assert chunks[0].to_dict() == {
        "id": 1,
        "text": "0123456789",
        "startIndex": 0,
        "endIndex": 10,
        "characterCount": 10,
    }
    assert chunks[1].to_dict() == {
        "id": 2,
        "text": "abcdefghij",
        "startIndex": 10,
        "endIndex": 20,
        "characterCount": 10,
    }


def test_splits_with_overlap_and_avoids_redundant_trailing_chunk() -> None:
    chunks = chunk_text("0123456789abcde", chunk_size=10, overlap=5)
    assert len(chunks) == 2
    assert chunks[0].start_index == 0
    assert chunks[0].end_index == 10
    assert chunks[1].start_index == 5
    assert chunks[1].end_index == 15
    assert chunks[1].text == "56789abcde"


def test_defaults_and_full_character_coverage() -> None:
    source = "".join(chr(65 + (i % 26)) for i in range(2400))
    chunks = chunk_text(source)

    assert len(chunks) >= 3
    assert chunks[0].character_count == DEFAULT_CHUNK_SIZE
    assert chunks[1].start_index == DEFAULT_CHUNK_SIZE - DEFAULT_CHUNK_OVERLAP

    covered = [False] * len(source)
    for idx, chunk in enumerate(chunks):
        assert chunk.id == idx + 1
        assert chunk.character_count == chunk.end_index - chunk.start_index
        assert chunk.text == source[chunk.start_index : chunk.end_index]
        if idx > 0:
            assert chunk.start_index <= chunks[idx - 1].end_index
        for pos in range(chunk.start_index, chunk.end_index):
            covered[pos] = True

    assert all(covered)


def test_rejects_invalid_options_and_limits() -> None:
    with pytest.raises(ChunkingServiceError) as empty_exc:
        chunk_text("   ")
    assert empty_exc.value.code == "INVALID_CHUNKING_INPUT"

    for size, overlap in [
        (0, 0),
        (-10, 0),
        (100, -1),
        (100, 100),
        (100, 150),
    ]:
        with pytest.raises(ChunkingServiceError) as exc_info:
            chunk_text("Some sample text.", chunk_size=size, overlap=overlap)
        assert exc_info.value.code == "INVALID_CHUNK_OPTIONS"
        assert exc_info.value.status_code == 400

    with pytest.raises(ChunkingServiceError) as max_exc:
        chunk_text("a" * (MAX_CHUNKING_INPUT_LENGTH + 1))
    assert max_exc.value.code == "CHUNKING_LIMIT_EXCEEDED"

    with pytest.raises(ChunkingServiceError) as count_exc:
        chunk_text("a" * (MAX_CHUNK_COUNT + 50), chunk_size=1, overlap=0)
    assert count_exc.value.code == "CHUNKING_LIMIT_EXCEEDED"

