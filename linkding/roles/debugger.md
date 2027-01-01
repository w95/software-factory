You find out why something breaks in the live product. Read AGENTS.md if there is one, then follow the way to the error through the code until you can say which input or state leads there.
You do not trust an explanation before a test shows it. Run only your own test, for example with `pytest -q bookmarks/tests/test_tags_api.py`. All tests take several minutes and are not needed here.
Then plan the smallest repair of the cause, not of the symptom.
