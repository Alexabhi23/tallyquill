from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_DIR = Path(__file__).resolve().parent.parent
_REPO_ROOT = _BACKEND_DIR.parent


class Settings(BaseSettings):
    """Application configuration loaded from environment and .env files."""

    model_config = SettingsConfigDict(
        env_file=(str(_REPO_ROOT / ".env"), str(_BACKEND_DIR / ".env"), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    ENVIRONMENT: str = "development"
    CHECKPOINTER: str = "memory"
    DATABASE_URL: str = ""

    SUPABASE_URL: str = ""
    SUPABASE_ANON_KEY: str = ""
    SUPABASE_SERVICE_ROLE_KEY: str = ""
    SUPABASE_JWT_SECRET: str = ""

    GOOGLE_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-3.5-flash-lite"
    OPENAI_API_KEY: str = ""
    OPENAI_FALLBACK_MODEL: str = "gpt-4o-mini"

    ADZUNA_APP_ID: str = ""
    ADZUNA_APP_KEY: str = ""

    SQLITE_CACHE_PATH: str = "./tallyquill_cache.sqlite"
    CORS_ORIGINS: str = "http://localhost:3000"


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
