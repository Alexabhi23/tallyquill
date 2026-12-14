"""LLM provider factory with primary Gemini and fallback OpenAI."""

from __future__ import annotations

import logging
from typing import Any, Sequence, Type, TypeVar

from langchain_core.language_models import BaseChatModel
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_openai import ChatOpenAI
from pydantic import BaseModel

from app.config import get_settings

logger = logging.getLogger(__name__)

T = TypeVar("T", bound=BaseModel)


def _is_configured(api_key: str | None) -> bool:
    if not api_key:
        return False
    cleaned = api_key.strip()
    return bool(cleaned) and not cleaned.startswith("your-")


def _build_primary_llm() -> BaseChatModel | None:
    settings = get_settings()
    if not _is_configured(settings.GOOGLE_API_KEY):
        return None
    return ChatGoogleGenerativeAI(
        model=settings.GEMINI_MODEL,
        google_api_key=settings.GOOGLE_API_KEY,
        temperature=0.1,
    )


def _build_fallback_llm() -> BaseChatModel | None:
    settings = get_settings()
    if not _is_configured(settings.OPENAI_API_KEY):
        return None
    return ChatOpenAI(
        model=settings.OPENAI_FALLBACK_MODEL,
        api_key=settings.OPENAI_API_KEY,
        temperature=0.1,
    )


class FallbackRunnable:
    """Invokes primary runnable and falls back to secondary on failure."""

    def __init__(self, primary: Any | None, fallback: Any | None, label: str = "llm") -> None:
        self._primary = primary
        self._fallback = fallback
        self._label = label

    def invoke(self, input_data: Any, config: dict[str, Any] | None = None) -> Any:
        errors: list[str] = []
        if self._primary is not None:
            try:
                return self._primary.invoke(input_data, config=config)
            except Exception as exc:
                logger.warning("Primary %s failed (%s); trying fallback", self._label, exc)
                errors.append(f"primary: {exc}")
        if self._fallback is not None:
            try:
                return self._fallback.invoke(input_data, config=config)
            except Exception as exc:
                logger.error("Fallback %s failed (%s)", self._label, exc)
                errors.append(f"fallback: {exc}")
        if not errors:
            raise RuntimeError(
                "No LLM provider configured. Set GOOGLE_API_KEY or OPENAI_API_KEY in .env."
            )
        raise RuntimeError(f"All LLM providers failed for {self._label}: {'; '.join(errors)}")

    async def ainvoke(self, input_data: Any, config: dict[str, Any] | None = None) -> Any:
        errors: list[str] = []
        if self._primary is not None:
            try:
                return await self._primary.ainvoke(input_data, config=config)
            except Exception as exc:
                logger.warning("Primary %s failed (%s); trying fallback", self._label, exc)
                errors.append(f"primary: {exc}")
        if self._fallback is not None:
            try:
                return await self._fallback.ainvoke(input_data, config=config)
            except Exception as exc:
                logger.error("Fallback %s failed (%s)", self._label, exc)
                errors.append(f"fallback: {exc}")
        if not errors:
            raise RuntimeError(
                "No LLM provider configured. Set GOOGLE_API_KEY or OPENAI_API_KEY in .env."
            )
        raise RuntimeError(f"All LLM providers failed for {self._label}: {'; '.join(errors)}")


def get_structured_llm(schema: Type[T]) -> FallbackRunnable:
    """Return a structured-output LLM runnable with Gemini->OpenAI fallback."""
    primary = _build_primary_llm()
    fallback = _build_fallback_llm()
    if primary is None and fallback is None:
        raise RuntimeError(
            "No LLM provider configured. Set GOOGLE_API_KEY or OPENAI_API_KEY in .env."
        )
    primary_structured = primary.with_structured_output(schema) if primary is not None else None
    fallback_structured = fallback.with_structured_output(schema) if fallback is not None else None
    return FallbackRunnable(
        primary_structured,
        fallback_structured,
        label=f"structured:{schema.__name__}",
    )


def get_tool_llm(tools: Sequence[Any]) -> FallbackRunnable:
    """Return a tool-bound LLM runnable with Gemini->OpenAI fallback."""
    primary = _build_primary_llm()
    fallback = _build_fallback_llm()
    if primary is None and fallback is None:
        raise RuntimeError(
            "No LLM provider configured. Set GOOGLE_API_KEY or OPENAI_API_KEY in .env."
        )
    tool_list = list(tools)
    primary_tools = primary.bind_tools(tool_list) if primary is not None else None
    fallback_tools = fallback.bind_tools(tool_list) if fallback is not None else None
    return FallbackRunnable(primary_tools, fallback_tools, label="tools")
