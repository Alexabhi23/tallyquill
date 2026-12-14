import re
from typing import Any

from langchain_core.tools import tool
import requests
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential

from app.analytics import convert_currency, fx_rate
from app.config import get_settings
from app.db import (
    is_configured,
    sqlite_cache_get,
    sqlite_cache_set,
    supabase_cache_get,
    supabase_cache_set,
)

# Full country names and unambiguous country tokens checked first so e.g. "Remote in UK"
# matches "uk" -> "gb" rather than treating preposition "in" as India.
_COUNTRY_FULL_KEYWORDS: list[tuple[str, tuple[str, ...]]] = [
    ("us", ("united states", "united states of america", "usa")),
    ("in", ("india",)),
    ("gb", ("united kingdom", "uk", "great britain", "england", "scotland", "wales")),
    ("ca", ("canada",)),
    ("au", ("australia",)),
    ("de", ("germany", "deutschland")),
    ("sg", ("singapore",)),
]

# City / state / region keywords checked before short 2-letter codes ("indiana" before "in", "austin" before "au").
_COUNTRY_KEYWORDS: list[tuple[str, tuple[str, ...]]] = [
    (
        "us",
        (
            "indiana",
            "texas",
            "austin",
            "new york",
            "nyc",
            "sf",
            "san francisco",
            "seattle",
            "chicago",
            "boston",
            "california",
            "los angeles",
            "denver",
            "atlanta",
        ),
    ),
    (
        "in",
        (
            "bengaluru",
            "bangalore",
            "mumbai",
            "delhi",
            "ncr",
            "hyderabad",
            "pune",
            "chennai",
            "kolkata",
            "gurgaon",
            "gurugram",
            "noida",
        ),
    ),
    (
        "gb",
        (
            "london",
            "manchester",
            "birmingham",
            "edinburgh",
            "bristol",
        ),
    ),
    ("ca", ("toronto", "vancouver", "montreal", "ottawa", "calgary")),
    ("au", ("sydney", "melbourne", "brisbane", "perth")),
    ("de", ("berlin", "munich", "hamburg", "frankfurt")),
    ("sg", ("singapore",)),
]

_VALID_ADZUNA_COUNTRIES = {"us", "in", "gb", "ca", "au", "de", "sg"}

_COUNTRY_CURRENCY: dict[str, str] = {
    "in": "INR",
    "us": "USD",
    "gb": "GBP",
    "ca": "CAD",
    "au": "AUD",
    "de": "EUR",
    "sg": "SGD",
}


def country_from_location(location: str) -> str:
    """Infer Adzuna two-letter country code from a free-text location string."""
    low = (location or "").strip().lower()
    if not low:
        return "us"

    for code, keywords in _COUNTRY_FULL_KEYWORDS:
        for kw in keywords:
            if re.search(rf"\b{re.escape(kw)}\b", low):
                return code

    for code, keywords in _COUNTRY_KEYWORDS:
        for kw in keywords:
            if re.search(rf"\b{re.escape(kw)}\b", low):
                return code

    if re.search(r"\bus\b", low):
        return "us"
    if re.search(r"\bgb\b", low):
        return "gb"
    # Only treat "in" as India when used as an explicit country suffix (", in" or standalone "in")
    if re.search(r"(?:,\s*in$|^in$)", low):
        return "in"

    return "us"


def normalize_adzuna_country(country: str, location: str = "") -> str:
    """Normalize and validate an Adzuna country code, falling back to location inference."""
    code = (country or "").strip().lower()
    if code == "uk":
        code = "gb"
    if code in _VALID_ADZUNA_COUNTRIES:
        return code
    inferred = country_from_location(location)
    return inferred if inferred in _VALID_ADZUNA_COUNTRIES else "us"


def currency_for_country(country: str) -> str:
    """Return default ISO currency code for an Adzuna country code."""
    return _COUNTRY_CURRENCY.get((country or "us").strip().lower(), "USD")


def _cache_key(what: str, where: str, country: str, max_days_old: int, pages: int) -> str:
    w = re.sub(r"\s+", " ", (what or "").strip().lower())
    loc = re.sub(r"\s+", " ", (where or "").strip().lower())
    c = (country or "us").strip().lower()
    return f"adzuna:{c}:{w}:{loc}:{max_days_old}:{pages}"


def _is_retryable_error(exc: BaseException) -> bool:
    if isinstance(exc, requests.HTTPError):
        status = exc.response.status_code if exc.response is not None else 0
        return status == 429 or status >= 500
    return isinstance(exc, requests.RequestException)


def _credentials_configured() -> bool:
    settings = get_settings()
    return is_configured(settings.ADZUNA_APP_ID) and is_configured(settings.ADZUNA_APP_KEY)


def _normalize_adzuna_result(item: dict[str, Any], country: str) -> dict[str, Any]:
    company_raw = item.get("company")
    company = (
        company_raw.get("display_name", "")
        if isinstance(company_raw, dict)
        else str(company_raw or "")
    )
    loc_raw = item.get("location")
    if isinstance(loc_raw, dict):
        location_display = str(loc_raw.get("display_name", "") or "")
        area = loc_raw.get("area") or []
        city = str(area[-1]) if isinstance(area, list) and area else ""
    else:
        location_display = str(loc_raw or "")
        city = ""

    if not city and location_display:
        city = location_display.split(",")[0].strip()

    return {
        "id": str(item.get("id", "")),
        "title": str(item.get("title", "") or "").strip(),
        "company": company.strip(),
        "city": city.strip(),
        "location": location_display.strip(),
        "description": str(item.get("description", "") or "").strip(),
        "salary_min": item.get("salary_min"),
        "salary_max": item.get("salary_max"),
        "salary_is_predicted": str(item.get("salary_is_predicted", "0")),
        "salary_period": str(item.get("salary_period", "annual") or "annual"),
        "source_currency": currency_for_country(country),
        "created": str(item.get("created", "") or ""),
        "redirect_url": str(item.get("redirect_url", "") or ""),
        "contract_time": str(item.get("contract_time", "") or ""),
        "contract_type": str(item.get("contract_type", "") or ""),
    }


@retry(
    retry=retry_if_exception(_is_retryable_error),
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=1, max=8),
    reraise=True,
)
def _fetch_adzuna_page(
    what: str,
    where: str,
    country: str,
    page: int,
    max_days_old: int,
) -> dict[str, Any]:
    settings = get_settings()
    url = f"https://api.adzuna.com/v1/api/jobs/{country}/search/{page}"
    params: dict[str, Any] = {
        "app_id": settings.ADZUNA_APP_ID,
        "app_key": settings.ADZUNA_APP_KEY,
        "results_per_page": 50,
        "what": what,
        "max_days_old": max_days_old,
        "content-type": "application/json",
    }
    if where and where.strip():
        params["where"] = where.strip()

    resp = requests.get(url, params=params, timeout=15)
    if resp.status_code == 429 or resp.status_code >= 500:
        resp.raise_for_status()
    resp.raise_for_status()
    return resp.json()


def fetch_from_cache(
    cache_key: str,
    user_id: str | None = None,
    token: str | None = None,
) -> dict[str, Any] | None:
    """Read cached postings from SQLite first, then Supabase fallback cache."""
    cached = sqlite_cache_get(cache_key)
    if cached and isinstance(cached.get("postings"), list):
        return cached
    sb_key = f"{user_id}:{cache_key}" if user_id else cache_key
    sb_cached = supabase_cache_get(sb_key, token=token)
    if sb_cached and isinstance(sb_cached.get("postings"), list):
        return sb_cached
    return None


def fetch_with_cache_fallback(
    what: str,
    where: str = "",
    country: str = "us",
    pages: int = 1,
    max_days_old: int = 30,
    user_id: str | None = None,
    token: str | None = None,
) -> dict[str, Any]:
    """Fetch postings from Adzuna with retry, writing cache on success and reading cache on failure."""
    country_code = normalize_adzuna_country(country, where)
    page_count = max(1, min(int(pages), 10))
    key = _cache_key(what, where, country_code, max_days_old, page_count)
    sb_key = f"{user_id}:{key}" if user_id else key

    try:
        if not _credentials_configured():
            raise RuntimeError("Adzuna credentials not configured")

        postings: list[dict[str, Any]] = []
        total_available = 0
        partial_warning: str | None = None
        for page in range(1, page_count + 1):
            try:
                data = _fetch_adzuna_page(what, where, country_code, page, max_days_old)
            except Exception as page_exc:
                if page == 1 or not postings:
                    raise
                partial_warning = f"partial fetch: page {page} failed ({page_exc})"
                break

            if page == 1:
                total_available = int(data.get("count") or 0)
            results = data.get("results") or []
            for item in results:
                postings.append(_normalize_adzuna_result(item, country_code))
            if len(results) < 50:
                break

        payload = {"postings": postings, "total_available": total_available}
        sqlite_cache_set(key, payload)
        supabase_cache_set(sb_key, payload, user_id=user_id, token=token)
        result: dict[str, Any] = {
            "postings": postings,
            "total_available": total_available,
            "from_cache": False,
            "cache_key": key,
        }
        if partial_warning:
            result["warning"] = partial_warning
            result["error"] = partial_warning
        return result
    except Exception as exc:
        cached = fetch_from_cache(key, user_id=user_id, token=token)
        if cached:
            cached_postings = cached.get("postings", [])
            return {
                "postings": cached_postings,
                "total_available": int(cached.get("total_available", len(cached_postings))),
                "from_cache": True,
                "cache_key": key,
                "error": str(exc),
            }
        return {
            "postings": [],
            "total_available": 0,
            "from_cache": False,
            "cache_key": key,
            "error": str(exc),
        }


@tool
def adzuna_search(
    what: str,
    where: str = "",
    country: str = "us",
    pages: int = 1,
    max_days_old: int = 30,
) -> dict[str, Any]:
    """Search Adzuna job postings for a role query and location, with retry and cache fallback."""
    return fetch_with_cache_fallback(
        what=what,
        where=where,
        country=country,
        pages=pages,
        max_days_old=max_days_old,
    )


@retry(
    retry=retry_if_exception(_is_retryable_error),
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=1, max=8),
    reraise=True,
)
def _fetch_adzuna_endpoint(endpoint: str, country: str, params: dict[str, Any]) -> dict[str, Any]:
    settings = get_settings()
    url = f"https://api.adzuna.com/v1/api/jobs/{country}/{endpoint}"
    full_params = {
        "app_id": settings.ADZUNA_APP_ID,
        "app_key": settings.ADZUNA_APP_KEY,
        "content-type": "application/json",
        **params,
    }
    resp = requests.get(url, params=full_params, timeout=15)
    if resp.status_code == 429 or resp.status_code >= 500:
        resp.raise_for_status()
    resp.raise_for_status()
    return resp.json()


@tool
def adzuna_histogram(what: str, where: str = "", country: str = "us") -> dict[str, Any]:
    """Fetch salary distribution histogram from Adzuna for a role and location."""
    country_code = normalize_adzuna_country(country, where)
    if not _credentials_configured():
        return {"histogram": {}, "error": "Adzuna credentials not configured"}
    params: dict[str, Any] = {"what": what}
    if where and where.strip():
        params["where"] = where.strip()
    try:
        data = _fetch_adzuna_endpoint("histogram", country_code, params)
        return {"histogram": data.get("histogram", {}), "country": country_code}
    except Exception as exc:
        return {"histogram": {}, "country": country_code, "error": str(exc)}


@tool
def adzuna_history(
    what: str, where: str = "", country: str = "us", months: int = 6
) -> dict[str, Any]:
    """Fetch historical monthly salary trends from Adzuna."""
    country_code = normalize_adzuna_country(country, where)
    if not _credentials_configured():
        return {"month": {}, "error": "Adzuna credentials not configured"}
    params: dict[str, Any] = {"what": what, "months": months}
    if where and where.strip():
        params["where"] = where.strip()
    try:
        data = _fetch_adzuna_endpoint("history", country_code, params)
        return {"month": data.get("month", {}), "country": country_code}
    except Exception as exc:
        return {"month": {}, "country": country_code, "error": str(exc)}


@tool
def fx_convert(amount: float, from_currency: str, to_currency: str) -> dict[str, Any]:
    """Convert a salary amount between currencies using static FX rates."""
    src = (from_currency or "USD").strip().upper()
    dst = (to_currency or "USD").strip().upper()
    rate = fx_rate(src, dst)
    converted = convert_currency(amount, src, dst)
    return {
        "amount": amount,
        "from_currency": src,
        "to_currency": dst,
        "rate": round(rate, 6),
        "converted_amount": converted,
    }
