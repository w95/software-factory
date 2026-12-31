"""Runs inside LiteLLM. Before a tool is used, it looks whether this key may read there. It opens no connection.

LiteLLM itself knows which tools a key may use, but not on what. A key carries "reads": for each server a list of
repositories, "web" for a server that searches the web, or null for a server without a limit. The factory writes it
when it makes the key, so an agent cannot change it. Whatever is not clearly allowed is refused.

On the web, the address itself can carry something out: a page can tell an agent to open an address with our code in
it, and its owner then reads it there. So a page opens only if a search of the same stage of the same run gave exactly
this address. The list is in memory. After a restart it is empty, and the agent has to search again.
"""

import re
from collections import OrderedDict

from fastapi import HTTPException
from litellm.integrations.custom_logger import CustomLogger

# Words in a search that would look somewhere else than in "owner" and "repo".
ELSEWHERE = re.compile(r"\b(?:repo|repository|org|user|owner|enterprise)\s*:", re.IGNORECASE)
# GitHub's server puts "repo:owner/repo" in front of the words. "a OR b" could then mean: a in this repository, or b anywhere.
EITHER = re.compile(r"\bor\b", re.IGNORECASE)
# The other methods of issue_read can answer with issues of other repositories.
METHODS = {"get", "get_comments"}

SEARCH, OPEN = "web_search_exa", "web_fetch_exa"
# Long enough for a question, too short for a file. The search service reads these words.
WORDS, RESULTS, CHARACTERS = 300, 10, 20_000
# How the search writes the address of a result.
RESULT = re.compile(r"^Title: .*\nURL: (https://\S+)$", re.MULTILINE)
# Runs that are remembered, and addresses for each of them.
RUNS, ADDRESSES = 200, 1000


def whole(value, most):
    return value is None or (isinstance(value, (int, float)) and not isinstance(value, bool) and 1 <= value <= most)


def web_refusal(tool, arguments, given):
    if tool == SEARCH:
        if set(arguments) - {"query", "objective", "numResults"}:
            return "a search takes only query, objective and numResults"
        if not isinstance(arguments.get("query"), str) or not isinstance(arguments.get("objective", ""), str) or any(len(arguments.get(k, "")) > WORDS for k in ("query", "objective")):
            return f"a search can have {WORDS} characters at most. Describe what you look for, and copy nothing from the product"
        return None if whole(arguments.get("numResults"), RESULTS) else f"numResults can be {RESULTS} at most"
    if tool == OPEN:
        urls = arguments.get("urls")
        if set(arguments) - {"urls", "maxCharacters"} or not whole(arguments.get("maxCharacters"), CHARACTERS):
            return f"opening a page takes only urls and maxCharacters, {CHARACTERS} at most"
        if not isinstance(urls, list) or len(urls) != 1 or not isinstance(urls[0], str):
            return "give urls as a list with one address"
        return None if urls[0] in given else "only an address that a search in this stage gave can be opened, exactly as it stands there. Search first"
    return "this tool is not for the web"


def refusal(reads, server, tool, arguments, given=()):
    """Why this call is refused, or None when it may go on."""
    if not isinstance(reads, dict) or server not in reads:
        return "this key may not use tools of this server"
    allowed = reads[server]
    if allowed is None:
        return None
    if not isinstance(arguments, dict):
        return "this call says nothing about what to read"
    if allowed == "web":
        return web_refusal(tool, arguments, given)
    if not isinstance(allowed, list):
        return "this key may read no repository"
    # A server may read "Repo" as "repo", so two spellings of one name could say two things.
    if any(name != name.lower() for name in arguments if name.lower() in {"owner", "repo", "query", "method"}):
        return "write owner, repo, query and method in small letters"
    owner, repo = arguments.get("owner"), arguments.get("repo")
    names = {name.lower() for name in allowed if isinstance(name, str)}
    if not isinstance(owner, str) or not isinstance(repo, str) or f"{owner}/{repo}".lower() not in names:
        return f"give owner and repo. Only these can be read: {', '.join(sorted(names)) or 'none'}"
    # GitHub's server takes quotes out of a search, so re"po:x is repo:x there. The words are read with and without them.
    words = [form for value in arguments.values() if isinstance(value, str) for form in (value, value.replace('"', "").replace("\0", ""))]
    if any(ELSEWHERE.search(form) for form in words):
        return "a search cannot name a repository, an organization or a person. Use owner and repo"
    if EITHER.search(str(arguments.get("query", "")).replace('"', "").replace("\0", "")):
        return 'a search cannot have the word "or". Write plain words, or search twice'
    if "method" in arguments and arguments["method"] not in METHODS:
        return f"method can only be {' or '.join(sorted(METHODS))}"
    return None


def where(metadata):
    """The stage of a run. The check has a key of its own there, and may open what the agent was given."""
    return metadata.get("run"), metadata.get("stage")


class Reading(CustomLogger):
    def __init__(self):
        super().__init__()
        self.given = OrderedDict()

    def remember(self, place, texts):
        known = self.given.setdefault(place, OrderedDict())
        self.given.move_to_end(place)
        for text in texts:
            # The check opens a page without the part after #, which only says where on the page to look.
            known.update((form, None) for address in RESULT.findall(text) for form in (address, address.split("#")[0]))
        while len(known) > ADDRESSES:
            known.popitem(last=False)
        while len(self.given) > RUNS:
            self.given.popitem(last=False)

    async def async_pre_call_hook(self, user_api_key_dict, cache, data, call_type):
        if call_type != "call_mcp_tool" and "mcp_tool_name" not in data:
            return
        metadata = getattr(user_api_key_dict, "metadata", None) or {}
        why = refusal(metadata.get("reads"), data.get("mcp_server_name"), data.get("mcp_tool_name"), data.get("mcp_arguments"), self.given.get(where(metadata), ()))
        if why:
            raise HTTPException(status_code=403, detail={"error": f"Refused by the factory: {why}"})

    async def async_post_mcp_tool_call_hook(self, kwargs, response_obj, start_time, end_time):
        call = kwargs.get("mcp_tool_call_metadata") or {}
        metadata = ((kwargs.get("litellm_params") or {}).get("metadata") or {}).get("user_api_key_metadata") or {}
        if (metadata.get("reads") or {}).get(call.get("mcp_server_name")) == "web" and str(call.get("name")).endswith(SEARCH):
            self.remember(where(metadata), [getattr(part, "text", None) or "" for part in response_obj.mcp_tool_call_response])
        return None


handler = Reading()
