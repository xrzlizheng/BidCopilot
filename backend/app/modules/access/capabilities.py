from __future__ import annotations

import importlib

CAPABILITY_DOMAINS = frozenset(
    {
        "tenant",
        "user",
        "role",
        "org",
        "asset",
        "knowledge",
        "template",
        "model",
        "audit",
        "compliance",
        "project",
        "opportunity",
    }
)

BASE_CAPABILITIES = frozenset(
    {
        "*",
        "tenant:read",
        "tenant:settings:manage",
        "user:read",
        "user:manage",
        "role:read",
        "role:manage",
        "role:assign",
        "org:read",
        "org:manage",
        "asset:read",
        "asset:write",
        "asset:import",
        "asset:delete",
        "asset:export",
        "asset:approve",
        "knowledge:read",
        "knowledge:use",
        "knowledge:write",
        "knowledge:publish",
        "knowledge:manage",
        "knowledge:export",
        "template:read",
        "template:use",
        "template:copy",
        "template:write",
        "template:publish",
        "template:manage",
        "model:use",
        "model:read_metadata",
        "model:manage",
        "model:manage_key",
        "model:policy:manage",
        "audit:read",
        "compliance:review",
        "compliance:break_glass",
        "compliance:export",
        "project:read",
        "project:write",
        "project:approve",
        "project:export",
        "opportunity:read",
        "opportunity:write",
        "opportunity:sync",
    }
)


def is_capability(value: str) -> bool:
    if value in BASE_CAPABILITIES:
        return True
    if value.endswith(":*"):
        return value[:-2] in CAPABILITY_DOMAINS
    return False


def validate_permissions(values: list[str] | tuple[str, ...]) -> None:
    unknown = sorted({value for value in values if not is_capability(value)})
    if unknown:
        raise ValueError(f"unknown capability: {', '.join(unknown)}")


# 企业版扩展点：overlay 提供 caps_extra.py 时注入额外能力域与能力词。
_EXTRA_DOMAINS: frozenset[str] = frozenset()
_EXTRA_CAPS: frozenset[str] = frozenset()
try:
    _caps_extra = importlib.import_module("app.modules.access.caps_extra")
except ImportError:
    pass
else:
    _EXTRA_DOMAINS = _caps_extra.EXTRA_CAPABILITY_DOMAINS
    _EXTRA_CAPS = _caps_extra.EXTRA_BASE_CAPABILITIES

CAPABILITY_DOMAINS = CAPABILITY_DOMAINS | _EXTRA_DOMAINS
BASE_CAPABILITIES = BASE_CAPABILITIES | _EXTRA_CAPS
