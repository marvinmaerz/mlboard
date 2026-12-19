from collections import Counter

from mlboard_server.main import create_app


def test_operation_ids_are_unique() -> None:
    # operationIds are route function names (see main._operation_id) and become
    # orval function/hook names, so duplicates would break the generated web client.
    schema = create_app().openapi()
    ids = [op["operationId"] for path in schema["paths"].values() for op in path.values()]
    duplicates = [i for i, n in Counter(ids).items() if n > 1]
    assert not duplicates, f"duplicate operationIds: {duplicates}"
