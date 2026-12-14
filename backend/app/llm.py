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
    if not cleaned:
        return False
    lower = cleaned.lower()
    return not (lower.startswith("your-") or "[your-" in lower)


def _build_primary_llm() -> BaseChatModel | None:
    settings = get_settings()
    if not _is_configured(settings.GOOGLE_API_KEY):
        return None
    kwargs: dict[str, Any] = {
        "model": settings.GEMINI_MODEL,
        "google_api_key": settings.GOOGLE_API_KEY,
    }
    if "3.5" not in str(settings.GEMINI_MODEL or ""):
        kwargs["temperature"] = 0.1
    return ChatGoogleGenerativeAI(**kwargs)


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
    primary_structured = None
    if primary is not None:
        try:
            primary_structured = primary.with_structured_output(schema)
        except Exception as exc:
            logger.warning(
                "Primary with_structured_output(%s) failed (%s); skipping primary",
                schema.__name__,
                exc,
            )
    fallback_structured = None
    if fallback is not None:
        try:
            fallback_structured = fallback.with_structured_output(schema)
        except Exception as exc:
            logger.warning(
                "Fallback with_structured_output(%s) failed (%s); skipping fallback",
                schema.__name__,
                exc,
            )
    if primary_structured is None and fallback_structured is None:
        raise RuntimeError(
            f"Failed to configure structured output ({schema.__name__}) for all available LLM providers."
        )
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
    primary_tools = None
    if primary is not None:
        try:
            primary_tools = primary.bind_tools(tool_list)
        except Exception as exc:
            logger.warning("Primary bind_tools failed (%s); skipping primary", exc)
    fallback_tools = None
    if fallback is not None:
        try:
            fallback_tools = fallback.bind_tools(tool_list)
        except Exception as exc:
            logger.warning("Fallback bind_tools failed (%s); skipping fallback", exc)
    if primary_tools is None and fallback_tools is None:
        raise RuntimeError("Failed to bind tools for all available LLM providers.")
    return FallbackRunnable(primary_tools, fallback_tools, label="tools")
