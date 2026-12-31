"""Runs inside LiteLLM. Before a tool is used, it looks whether this key may read there. It opens no connection.

LiteLLM itself knows which tools a key may use, but not on what. A key carries "reads": for each server a list of
repositories, or null for a server without a limit. The factory writes it when it makes the key, so an agent cannot
change it. Whatever is not clearly allowed is refused.
"""

import re

from fastapi import HTTPException
from litellm.integrations.custom_logger import CustomLogger

# Words in a search that would look somewhere else than in "owner" and "repo".
ELSEWHERE = re.compile(r"\b(?:repo|org|user|owner|enterprise)\s*:", re.IGNORECASE)
# The other methods of issue_read can answer with issues of other repositories.
METHODS = {"get", "get_comments"}


def refusal(reads, server, arguments):
    """Why this call is refused, or None when it may go on."""
    if not isinstance(reads, dict) or server not in reads:
        return "this key may not use tools of this server"
    allowed = reads[server]
    if allowed is None:
        return None
    if not isinstance(allowed, list) or not isinstance(arguments, dict):
        return "this key may read no repository"
    owner, repo = arguments.get("owner"), arguments.get("repo")
    names = {name.lower() for name in allowed if isinstance(name, str)}
    if not isinstance(owner, str) or not isinstance(repo, str) or f"{owner}/{repo}".lower() not in names:
        return f"give owner and repo. Only these can be read: {', '.join(sorted(names)) or 'none'}"
    if any(isinstance(value, str) and ELSEWHERE.search(value) for value in arguments.values()):
        return "a search cannot name a repository, an organization or a person. Use owner and repo"
    if "method" in arguments and arguments["method"] not in METHODS:
        return f"method can only be {' or '.join(sorted(METHODS))}"
    return None


class Reading(CustomLogger):
    async def async_pre_call_hook(self, user_api_key_dict, cache, data, call_type):
        if call_type != "call_mcp_tool" and "mcp_tool_name" not in data:
            return
        metadata = getattr(user_api_key_dict, "metadata", None) or {}
        why = refusal(metadata.get("reads"), data.get("mcp_server_name"), data.get("mcp_arguments"))
        if why:
            raise HTTPException(status_code=403, detail={"error": f"Refused by the factory: {why}"})


handler = Reading()
