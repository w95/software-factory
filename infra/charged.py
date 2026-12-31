"""Runs inside LiteLLM, the only place that has the provider's answer and its key. It opens no connection and reads no key.

LiteLLM counts a call as tokens times the list price, and forgets what the provider says that it really charged.
This keeps that number, and who answered, in LiteLLM's own line about the call (metadata.spend_logs_metadata).
Nothing here may change, delay or break an answer: whatever goes wrong leaves the price unknown.
It also takes the choice of a key out of requests, see async_pre_call_hook.
"""

import json
import math

from litellm.integrations.custom_logger import CustomLogger


def charged(usage):
    """The price in US dollars, or None when the provider did not say it."""
    cost = usage.get("cost") if isinstance(usage, dict) else None
    # With a key of one's own at the provider behind OpenRouter, this is only OpenRouter's fee.
    if isinstance(cost, bool) or not isinstance(cost, (int, float)) or not math.isfinite(cost) or cost < 0 or usage.get("is_byok"):
        return None
    return cost


def note(data, cost, provider):
    """Replaces everything that was there, because an agent can send this field itself."""
    for name in ("litellm_metadata", "metadata"):
        if isinstance(data.get(name), dict):
            data[name]["spend_logs_metadata"] = {"charged_usd": cost, "charged_by": provider if isinstance(provider, str) else None}


class Charged(CustomLogger):
    async def async_pre_call_hook(self, user_api_key_dict, cache, data, call_type):
        # The settings choose the key for a model. LiteLLM would let a request name another one, and a name that does not
        # exist would make it stop using the model for every run.
        data.pop("litellm_credential_name", None)
        note(data, None, None)

    async def async_post_call_success_hook(self, data, user_api_key_dict, response):
        try:
            answer = response if isinstance(response, dict) else response.model_dump()
            note(data, charged(answer.get("usage")), answer.get("provider"))
        except Exception:
            note(data, None, None)
        return response

    async def async_post_call_streaming_iterator_hook(self, user_api_key_dict, response, request_data):
        note(request_data, None, None)
        rest, provider = b"", None
        async for part in response:
            try:
                if isinstance(part, (bytes, bytearray)):
                    *lines, rest = (rest + part).split(b"\n")
                    for line in lines:
                        # Text of the model has its quotation marks escaped, so it cannot look like these events.
                        if not line.startswith(b"data:") or not (b'"message_start"' in line or b'"message_delta"' in line):
                            continue
                        event = json.loads(line[5:])
                        provider = event.get("provider") or (event.get("message") or {}).get("provider") or provider
                        if event.get("type") == "message_delta":
                            note(request_data, charged(event.get("usage")), provider)
            except Exception:
                rest = b""
            yield part


handler = Charged()
