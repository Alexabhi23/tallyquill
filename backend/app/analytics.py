from datetime import datetime, timezone
import re
from typing import Any, Literal

import pandas as pd

from app.schemas import (
    Brief,
    BriefDraft,
    Insight,
    Outlook,
    Recommendations,
    SalaryStats,
    SkillStat,
)

STATIC_FX_TO_USD: dict[str, float] = {
    "USD": 1.0,
    "INR": 84.0,
    "GBP": 0.79,
    "EUR": 0.92,
    "CAD": 1.39,
    "AUD": 1.53,
    "SGD": 1.34,
}

_PERIOD_MULTIPLIER: dict[str, float] = {
    "hourly": 2080.0,
    "hour": 2080.0,
    "hr": 2080.0,
    "monthly": 12.0,
    "month": 12.0,
    "mo": 12.0,
    "weekly": 52.0,
    "week": 52.0,
    "wk": 52.0,
    "daily": 260.0,
    "day": 260.0,
    "annual": 1.0,
    "yearly": 1.0,
    "year": 1.0,
    "": 1.0,
}

_SKILL_SYNONYMS: dict[str, str] = {
    "python": "Python",
    "python3": "Python",
    "py": "Python",
    "sql": "SQL",
    "t-sql": "SQL",
    "pl/sql": "SQL",
    "postgres": "PostgreSQL",
    "postgresql": "PostgreSQL",
    "mysql": "MySQL",
    "javascript": "JavaScript",
    "js": "JavaScript",
    "typescript": "TypeScript",
    "ts": "TypeScript",
    "react": "React",
    "react.js": "React",
    "reactjs": "React",
    "next.js": "Next.js",
    "nextjs": "Next.js",
    "node.js": "Node.js",
    "nodejs": "Node.js",
    "kubernetes": "Kubernetes",
    "k8s": "Kubernetes",
    "docker": "Docker",
    "aws": "AWS",
    "amazon web services": "AWS",
    "gcp": "GCP",
    "google cloud": "GCP",
    "google cloud platform": "GCP",
    "azure": "Azure",
    "microsoft azure": "Azure",
    "power bi": "Power BI",
    "powerbi": "Power BI",
    "tableau": "Tableau",
    "looker": "Looker",
    "excel": "Excel",
    "ms excel": "Excel",
    "microsoft excel": "Excel",
    "pandas": "pandas",
    "numpy": "NumPy",
    "scikit-learn": "scikit-learn",
    "sklearn": "scikit-learn",
    "pytorch": "PyTorch",
    "tensorflow": "TensorFlow",
    "spark": "Apache Spark",
    "pyspark": "Apache Spark",
    "apache spark": "Apache Spark",
    "airflow": "Airflow",
    "apache airflow": "Airflow",
    "dbt": "dbt",
    "snowflake": "Snowflake",
    "bigquery": "BigQuery",
    "redshift": "Redshift",
    "terraform": "Terraform",
    "fastapi": "FastAPI",
    "django": "Django",
    "flask": "Flask",
    "go": "Go",
    "golang": "Go",
    "rust": "Rust",
    "java": "Java",
    "c++": "C++",
    "cpp": "C++",
    "c#": "C#",
    "csharp": "C#",
    "git": "Git",
    "ci/cd": "CI/CD",
    "cicd": "CI/CD",
    "graphql": "GraphQL",
    "rest": "REST APIs",
    "rest api": "REST APIs",
    "rest apis": "REST APIs",
    "restful": "REST APIs",
    "figma": "Figma",
    "jira": "Jira",
    "agile": "Agile",
    "scrum": "Agile",
    "etl": "ETL",
    "machine learning": "Machine Learning",
    "ml": "Machine Learning",
    "statistics": "Statistics",
    "statistical analysis": "Statistics",
    "a/b testing": "A/B Testing",
    "ab testing": "A/B Testing",
    "langchain": "LangChain",
    "langgraph": "LangGraph",
    "llm": "LLMs",
    "llms": "LLMs",
    "large language models": "LLMs",
    "kafka": "Kafka",
    "apache kafka": "Kafka",
    "redis": "Redis",
    "mongodb": "MongoDB",
    "r": "R",
}

_SKILL_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (
        re.compile(
            rf"(?<![A-Za-z0-9]){re.escape(alias)}(?![A-Za-z0-9])",
            re.IGNORECASE,
        ),
        canonical,
    )
    for alias, canonical in sorted(_SKILL_SYNONYMS.items(), key=lambda x: len(x[0]), reverse=True)
    if alias not in {"py", "js", "ts", "r", "ml", "go"}
]

_STRICT_SHORT_SKILLS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bR\b"), "R"),
    (re.compile(r"\bGo\b|\bGolang\b", re.IGNORECASE), "Go"),
    (re.compile(r"\bML\b"), "Machine Learning"),
]

_STOPWORDS = {
    "a",
    "an",
    "the",
    "and",
    "or",
    "of",
    "in",
    "for",
    "to",
    "with",
    "at",
    "on",
    "by",
    "role",
    "job",
}


def fx_rate(from_cur: str, to_cur: str) -> float:
    """Return multiplicative FX rate to convert 1 unit of from_cur into to_cur."""
    src = (from_cur or "USD").strip().upper()
    dst = (to_cur or "USD").strip().upper()
    if src == dst:
        return 1.0
    src_per_usd = STATIC_FX_TO_USD.get(src, 1.0)
    dst_per_usd = STATIC_FX_TO_USD.get(dst, 1.0)
    return dst_per_usd / src_per_usd


def convert_currency(amount: float, from_cur: str, to_cur: str) -> float:
    """Convert monetary amount from source currency to target currency."""
    return round(float(amount) * fx_rate(from_cur, to_cur), 2)


def _norm_text(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "").strip().lower())


def dedupe_postings(postings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Deduplicate postings first by ID, then by normalized (title, company, city)."""
    seen_ids: set[str] = set()
    seen_keys: set[tuple[str, str, str]] = set()
    unique: list[dict[str, Any]] = []

    for idx, posting in enumerate(postings):
        pid = str(posting.get("id") or "").strip() or f"anon-{idx}"
        if pid and pid in seen_ids:
            continue

        title = _norm_text(posting.get("title"))
        company = _norm_text(posting.get("company"))
        city = _norm_text(posting.get("city") or str(posting.get("location") or "").split(",")[0])
        dedupe_key = (title, company, city)
        if dedupe_key in seen_keys:
            continue

        if pid:
            seen_ids.add(pid)
        seen_keys.add(dedupe_key)
        unique.append(posting)

    return unique


def _tokenize(text: str) -> set[str]:
    return {
        tok
        for tok in re.findall(r"[a-z0-9+#.]+", (text or "").lower())
        if tok and tok not in _STOPWORDS and len(tok) > 1
    }


def filter_relevant_postings(
    postings: list[dict[str, Any]],
    target_titles: list[str],
    role: str,
) -> list[dict[str, Any]]:
    """Filter postings by title/description overlap against role and target titles."""
    if not postings:
        return []

    queries = [q.strip() for q in [role, *target_titles] if q and q.strip()]
    if not queries:
        return postings

    query_phrases = [q.lower() for q in queries]
    query_tokens = set()
    for q in queries:
        query_tokens |= _tokenize(q)

    scored: list[tuple[float, dict[str, Any]]] = []
    for posting in postings:
        title = str(posting.get("title") or "")
        desc = str(posting.get("description") or "")
        title_lower = title.lower()
        title_tokens = _tokenize(title)
        desc_tokens = _tokenize(desc)

        score = 0.0
        if any(phrase in title_lower for phrase in query_phrases):
            score += 4.0
        title_overlap = len(query_tokens & title_tokens)
        desc_overlap = len(query_tokens & desc_tokens)
        score += title_overlap * 2.0 + desc_overlap * 0.5
        scored.append((score, posting))

    kept = [p for score, p in scored if score >= 2.0]
    if kept:
        return kept

    positive = [p for score, p in sorted(scored, key=lambda x: x[0], reverse=True) if score > 0]
    return positive


def annualize_salary(
    min_val: float | int | None,
    max_val: float | int | None,
    period: str | None,
    salary_is_predicted: str | int | bool | None,
    from_currency: str,
    target_currency: str,
) -> dict[str, Any]:
    """Annualize and convert disclosed salary bounds, excluding predicted salaries."""
    predicted_flag = str(salary_is_predicted or "0").strip().lower()
    if predicted_flag in ("1", "true", "yes"):
        return {
            "annual_min": None,
            "annual_max": None,
            "annual_mid": None,
            "is_disclosed": False,
            "predicted_excluded": True,
        }

    if min_val is None and max_val is None:
        return {
            "annual_min": None,
            "annual_max": None,
            "annual_mid": None,
            "is_disclosed": False,
            "predicted_excluded": False,
        }

    norm_period = (period or "annual").strip().lower()
    multiplier = _PERIOD_MULTIPLIER.get(norm_period, 1.0)

    annual_min = (
        convert_currency(float(min_val) * multiplier, from_currency, target_currency)
        if min_val is not None
        else None
    )
    annual_max = (
        convert_currency(float(max_val) * multiplier, from_currency, target_currency)
        if max_val is not None
        else None
    )

    if annual_min is not None and annual_max is not None:
        annual_mid = round((annual_min + annual_max) / 2.0, 2)
    else:
        annual_mid = annual_min if annual_min is not None else annual_max

    return {
        "annual_min": annual_min,
        "annual_max": annual_max,
        "annual_mid": annual_mid,
        "is_disclosed": annual_mid is not None,
        "predicted_excluded": False,
    }


def canonicalize_skill(raw: str) -> str:
    """Map raw skill variant to a canonical skill display name."""
    cleaned = re.sub(r"\s+", " ", (raw or "").strip())
    if not cleaned:
        return ""
    key = cleaned.lower()
    if key in _SKILL_SYNONYMS:
        return _SKILL_SYNONYMS[key]
    return cleaned


def extract_skills_rule_based(text: str) -> list[str]:
    """Extract canonical skills from job text using deterministic boundary patterns."""
    if not text:
        return []
    found: list[str] = []
    seen: set[str] = set()

    for pattern, canonical in _SKILL_PATTERNS:
        if pattern.search(text) and canonical not in seen:
            seen.add(canonical)
            found.append(canonical)

    for pattern, canonical in _STRICT_SHORT_SKILLS:
        if pattern.search(text) and canonical not in seen:
            seen.add(canonical)
            found.append(canonical)

    return found


def compute_confidence(
    n: int,
    agreement: float,
    served_from_cache: bool = False,
) -> Literal["High", "Medium", "Low"]:
    """Compute rule-based confidence tier, downgrading 1 tier when served from cache."""
    if n >= 30 and agreement >= 0.70:
        tier: Literal["High", "Medium", "Low"] = "High"
    elif n >= 10:
        tier = "Medium"
    else:
        tier = "Low"

    if served_from_cache:
        if tier == "High":
            return "Medium"
        if tier == "Medium":
            return "Low"
    return tier


def compute_outlook(stats: dict[str, Any]) -> dict[str, Any]:
    """Compute deterministic hiring outlook over 5 market-health factors."""
    salary = stats.get("salary", {})
    total_count = int(stats.get("total_count", salary.get("total_count", 0)) or 0)
    disclosure_pct = float(salary.get("disclosure_pct", 0.0) or 0.0)
    top3_share = float(stats.get("top3_employer_share", 0.5) or 0.0)
    fresh_14d_pct = float(stats.get("fresh_14d_pct", 50.0) or 0.0)

    median = salary.get("median")
    q25 = salary.get("q25")
    q75 = salary.get("q75")

    volume_factor = min(1.0, total_count / 40.0)
    employer_factor = max(0.0, 1.0 - min(1.0, top3_share))
    disclosure_factor = min(1.0, disclosure_pct / 60.0)
    # Use a neutral 0.5 freshness score when no posting timestamps parsed (parsed_dates == 0)
    parsed_dates = stats.get("parsed_dates")
    if parsed_dates is not None and int(parsed_dates) == 0:
        freshness_factor = 0.5
    else:
        freshness_factor = max(0.0, min(1.0, fresh_14d_pct / 100.0))

    if median and q25 is not None and q75 is not None and float(median) > 0:
        iqr_ratio = max(0.0, (float(q75) - float(q25)) / float(median))
        spread_factor = max(0.2, min(1.0, 1.0 - max(0.0, iqr_ratio - 0.35) * 1.23))
    else:
        spread_factor = 0.5

    factors = {
        "volume": round(volume_factor, 3),
        "employer_concentration": round(employer_factor, 3),
        "pay_disclosure": round(disclosure_factor, 3),
        "freshness": round(freshness_factor, 3),
        "pay_spread": round(spread_factor, 3),
    }

    score = round(
        0.30 * volume_factor
        + 0.20 * employer_factor
        + 0.20 * disclosure_factor
        + 0.15 * freshness_factor
        + 0.15 * spread_factor,
        3,
    )

    if score >= 0.65:
        label: Literal["Favourable", "Competitive", "Hard to fill"] = "Favourable"
        boxes = 2
    elif score >= 0.40:
        label = "Competitive"
        boxes = 3
    else:
        label = "Hard to fill"
        boxes = 5

    return {
        "label": label,
        "score": score,
        "boxes": boxes,
        "factors": factors,
    }


def _infer_remote(posting: dict[str, Any]) -> str:
    text = f"{posting.get('title', '')} {posting.get('location', '')} {posting.get('description', '')}".lower()
    if "hybrid" in text:
        return "hybrid"
    if "remote" in text or "work from home" in text or "wfh" in text:
        return "remote"
    return "onsite"


def _infer_seniority(posting: dict[str, Any]) -> str:
    title = str(posting.get("title") or "").lower()
    if any(k in title for k in ("principal", "staff", "director", "head", "lead", "vp")):
        return "lead"
    if any(k in title for k in ("senior", "sr.", "sr ", "iii")):
        return "senior"
    if any(k in title for k in ("junior", "jr.", "jr ", "entry", "intern", "graduate", "associate")):
        return "junior"
    return "mid"


def compute_stats(
    postings: list[dict[str, Any]],
    batch_results: list[dict[str, Any]],
    request: dict[str, Any],
    served_from_cache: bool = False,
) -> dict[str, Any]:
    """Compute all numeric statistics from postings and batch extractions using pandas."""
    target_currency = str(request.get("currency") or "USD").strip().upper()
    total_count = len(postings)

    extraction_by_id: dict[str, dict[str, Any]] = {}
    for item in batch_results:
        pid = str(item.get("posting_id") or "").strip()
        if pid:
            extraction_by_id[pid] = item

    annual_mids: list[float] = []
    predicted_excluded_count = 0
    seen_currencies: set[str] = {target_currency}
    skill_to_ids: dict[str, list[str]] = {}
    skill_seen_pairs: set[tuple[str, str]] = set()
    employer_counts: dict[str, int] = {}
    remote_counts: dict[str, int] = {"remote": 0, "hybrid": 0, "onsite": 0}
    seniority_counts: dict[str, int] = {"junior": 0, "mid": 0, "senior": 0, "lead": 0}

    now_utc = datetime.now(timezone.utc)
    parsed_dates = 0
    fresh_14d = 0

    for idx, posting in enumerate(postings):
        pid = str(posting.get("id") or "").strip() or f"anon-{idx}"
        src_cur = str(posting.get("source_currency") or target_currency).strip().upper()
        seen_currencies.add(src_cur)

        sal = annualize_salary(
            posting.get("salary_min"),
            posting.get("salary_max"),
            posting.get("salary_period"),
            posting.get("salary_is_predicted"),
            src_cur,
            target_currency,
        )
        if sal["predicted_excluded"]:
            predicted_excluded_count += 1
        elif sal["is_disclosed"] and sal["annual_mid"] is not None:
            annual_mids.append(float(sal["annual_mid"]))

        ext = extraction_by_id.get(pid, {})
        raw_skills = list(ext.get("skills") or [])
        if not raw_skills:
            text_blob = f"{posting.get('title', '')}\n{posting.get('description', '')}"
            raw_skills = extract_skills_rule_based(text_blob)

        for raw_skill in raw_skills:
            canon = canonicalize_skill(raw_skill)
            if not canon:
                continue
            pair = (canon, pid)
            if pair not in skill_seen_pairs:
                skill_seen_pairs.add(pair)
                skill_to_ids.setdefault(canon, []).append(pid)

        company = str(posting.get("company") or "").strip() or "Unknown"
        employer_counts[company] = employer_counts.get(company, 0) + 1

        remote_val = str(ext.get("remote_type") or _infer_remote(posting)).strip().lower()
        if remote_val not in remote_counts:
            remote_val = "onsite"
        remote_counts[remote_val] += 1

        sen_val = str(ext.get("seniority") or _infer_seniority(posting)).strip().lower()
        if sen_val not in seniority_counts:
            sen_val = "mid"
        seniority_counts[sen_val] += 1

        created_str = str(posting.get("created") or "").strip()
        if created_str:
            try:
                dt = datetime.fromisoformat(created_str.replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                parsed_dates += 1
                if (now_utc - dt).days <= 14:
                    fresh_14d += 1
            except ValueError:
                pass

    disclosed_count = len(annual_mids)
    disclosure_pct = round((disclosed_count / total_count) * 100.0, 1) if total_count else 0.0

    if annual_mids:
        series = pd.Series(annual_mids, dtype="float64")
        sal_min = round(float(series.min()), 2)
        sal_q25 = round(float(series.quantile(0.25)), 2)
        sal_median = round(float(series.median()), 2)
        sal_q75 = round(float(series.quantile(0.75)), 2)
        sal_max = round(float(series.max()), 2)
    else:
        sal_min = sal_q25 = sal_median = sal_q75 = sal_max = None

    fx_rates = {
        cur: round(fx_rate(cur, target_currency), 6)
        for cur in sorted(seen_currencies)
    }

    salary_stats = {
        "currency": target_currency,
        "min": sal_min,
        "q25": sal_q25,
        "median": sal_median,
        "q75": sal_q75,
        "max": sal_max,
        "disclosed_count": disclosed_count,
        "total_count": total_count,
        "disclosure_pct": disclosure_pct,
        "predicted_excluded_count": predicted_excluded_count,
        "fx_rates": fx_rates,
    }

    skills_list: list[dict[str, Any]] = []
    for skill, ids in skill_to_ids.items():
        cnt = len(ids)
        share_pct = round((cnt / total_count) * 100.0, 1) if total_count else 0.0
        skills_list.append(
            {
                "skill": skill,
                "count": cnt,
                "share_pct": share_pct,
                "posting_ids": ids,
            }
        )
    skills_list.sort(key=lambda s: (-s["count"], s["skill"]))
    top_skills = skills_list[:15]

    sorted_employers = sorted(employer_counts.items(), key=lambda x: x[1], reverse=True)
    top3_total = sum(cnt for _, cnt in sorted_employers[:3])
    top3_employer_share = round(top3_total / total_count, 3) if total_count else 0.0
    fresh_14d_pct = round((fresh_14d / parsed_dates) * 100.0, 1) if parsed_dates else 0.0

    computed = {
        "salary": salary_stats,
        "skills": top_skills,
        "total_count": total_count,
        "unique_employers": len(employer_counts),
        "top3_employer_share": top3_employer_share,
        "top_employers": [{"company": c, "count": n} for c, n in sorted_employers[:5]],
        "fresh_14d_pct": fresh_14d_pct,
        "parsed_dates": parsed_dates,
        "remote_counts": remote_counts,
        "seniority_counts": seniority_counts,
        "served_from_cache": served_from_cache,
    }
    computed["outlook"] = compute_outlook(computed)
    return computed


def _format_money(value: float | None, currency: str) -> str:
    if value is None:
        return "N/A"
    cur = (currency or "USD").strip().upper()
    if cur == "INR" and abs(value) >= 100_000:
        lakhs = value / 100_000.0
        formatted = f"{lakhs:.2f}".rstrip("0").rstrip(".")
        return f"₹{formatted}L"
    symbol_map = {"USD": "$", "INR": "₹", "GBP": "£", "EUR": "€", "CAD": "C$", "AUD": "A$", "SGD": "S$"}
    sym = symbol_map.get(cur, f"{cur} ")
    return f"{sym}{value:,.0f}"


def assemble_brief(
    draft: BriefDraft,
    stats: dict[str, Any],
    postings: list[dict[str, Any]],
    run_notes: list[str],
    served_from_cache: bool = False,
) -> Brief:
    """Bind deterministic Python stats and rule-based confidence onto the LLM BriefDraft."""
    salary = SalaryStats(**stats["salary"])
    skills = [SkillStat(**s) for s in stats.get("skills", [])]
    outlook_raw = stats["outlook"]
    outlook = Outlook(
        label=outlook_raw["label"],
        score=outlook_raw["score"],
        boxes=outlook_raw["boxes"],
        reason=draft.outlook_reason,
        factors=outlook_raw.get("factors", {}),
    )

    valid_ids = {str(p.get("id") or "").strip() for p in postings if p.get("id")}
    insights: list[Insight] = []
    for item in draft.insight_drafts:
        filtered_ids = list(dict.fromkeys(pid for pid in item.posting_ids if pid in valid_ids))
        n = len(filtered_ids)
        conf = compute_confidence(n, item.agreement_pct, served_from_cache=served_from_cache)
        insights.append(
            Insight(
                text=item.text,
                confidence=conf,
                n=n,
                posting_ids=filtered_ids,
            )
        )

    if salary.q25 is not None and salary.q75 is not None:
        target_band = f"{_format_money(salary.q25, salary.currency)} - {_format_money(salary.q75, salary.currency)}"
    elif salary.median is not None:
        target_band = f"~{_format_money(salary.median, salary.currency)}"
    else:
        target_band = "Undisclosed in sampled postings"

    recommendations = Recommendations(
        recommended_titles=draft.recommended_titles,
        target_band=target_band,
        top_skills=[s.skill for s in skills[:5]],
        jd_opener=draft.jd_opener,
    )

    evidence = [
        {
            "id": str(p.get("id") or ""),
            "title": p.get("title", ""),
            "company": p.get("company", ""),
            "location": p.get("location", ""),
            "created": p.get("created", ""),
            "salary_min": p.get("salary_min"),
            "salary_max": p.get("salary_max"),
            "source_currency": p.get("source_currency", salary.currency),
            "salary_is_predicted": p.get("salary_is_predicted", "0"),
            "redirect_url": p.get("redirect_url", ""),
        }
        for p in postings
    ]

    notes = list(run_notes)
    fx_desc = ", ".join(f"1 {k} = {v} {salary.currency}" for k, v in salary.fx_rates.items())
    if fx_desc and not any("FX rates:" in n for n in notes):
        notes.append(f"FX rates: {fx_desc}")
    if served_from_cache and not any("served from cache" in n.lower() for n in notes):
        notes.append("CACHE: served from cache; confidence lowered by one tier.")

    return Brief(
        summary=draft.summary,
        insights=insights,
        recommendations=recommendations,
        outlook=outlook,
        salary=salary,
        skills=skills,
        evidence=evidence,
        run_notes=notes,
    )


_STANDARD_PROSE_CONSTANTS = {14.0, 25.0, 30.0, 60.0, 75.0, 90.0}


def _known_numbers_from_stats(stats: dict[str, Any]) -> set[float]:
    sal = stats.get("salary", {})
    total_count = int(stats.get("total_count", sal.get("total_count", 0)) or 0)
    known: set[float] = {
        float(total_count),
        float(stats.get("unique_employers", 0)),
        float(stats.get("fresh_14d_pct", 0)),
        float(sal.get("disclosed_count", 0)),
        float(sal.get("total_count", 0)),
        float(sal.get("disclosure_pct", 0)),
        float(sal.get("predicted_excluded_count", 0)),
    }
    top3_share = stats.get("top3_employer_share")
    if top3_share is not None:
        known.add(float(top3_share))
        known.add(round(float(top3_share) * 100.0, 1))
    for emp in stats.get("top_employers", []):
        cnt = float(emp.get("count", 0))
        known.add(cnt)
        if total_count:
            known.add(round((cnt / total_count) * 100.0, 1))
    for key in ("min", "q25", "median", "q75", "max"):
        val = sal.get(key)
        if val is not None:
            fval = float(val)
            known.add(fval)
            known.add(round(fval / 1000.0, 1))
            known.add(round(fval / 100000.0, 2))
            known.add(round(fval / 1000000.0, 2))
    for skill in stats.get("skills", []):
        known.add(float(skill.get("count", 0)))
        known.add(float(skill.get("share_pct", 0)))
    for v in stats.get("remote_counts", {}).values():
        fv = float(v)
        known.add(fv)
        if total_count:
            known.add(round((fv / total_count) * 100.0, 1))
    for v in stats.get("seniority_counts", {}).values():
        fv = float(v)
        known.add(fv)
        if total_count:
            known.add(round((fv / total_count) * 100.0, 1))
    outlook = stats.get("outlook", {})
    if outlook.get("score") is not None:
        known.add(float(outlook["score"]))
    if outlook.get("boxes") is not None:
        known.add(float(outlook["boxes"]))
    return known


def _matches_known(num: float, known: set[float]) -> bool:
    for k in known:
        if abs(k) <= 20 and float(k).is_integer():
            tol = 0.15
        elif abs(k) < 1.0:
            tol = 0.05
        else:
            tol = max(1.0, abs(k) * 0.02)
        if abs(num - k) <= tol:
            return True
    return False


def _parse_prose_number(raw: str) -> float | None:
    text = raw.strip()
    lower = text.lower()
    multiplier = 1.0
    if lower.endswith(("lakhs", "lakh")):
        multiplier = 100_000.0
        text = re.sub(r"(?i)\s*lakhs?$", "", text)
    elif lower.endswith("l"):
        multiplier = 100_000.0
        text = text[:-1]
    elif lower.endswith("m"):
        multiplier = 1_000_000.0
        text = text[:-1]
    elif lower.endswith("k"):
        multiplier = 1_000.0
        text = text[:-1]
    cleaned = re.sub(r"[^0-9.]", "", text)
    if not cleaned:
        return None
    try:
        return float(cleaned) * multiplier
    except ValueError:
        return None


def verify_brief_numbers(brief: Brief, stats: dict[str, Any]) -> list[str]:
    """Check every structured metric and prose statistic in Brief against computed stats."""
    issues: list[str] = []
    sal_expected = stats.get("salary", {})

    for field in (
        "currency",
        "min",
        "q25",
        "median",
        "q75",
        "max",
        "disclosed_count",
        "total_count",
        "disclosure_pct",
        "predicted_excluded_count",
    ):
        actual = getattr(brief.salary, field)
        expected = sal_expected.get(field)
        if isinstance(actual, (int, float)) and isinstance(expected, (int, float)):
            if abs(float(actual) - float(expected)) > 0.05:
                issues.append(f"salary.{field} mismatch: got {actual}, expected {expected}")
        elif actual != expected:
            issues.append(f"salary.{field} mismatch: got {actual}, expected {expected}")

    expected_skills = {s["skill"]: s for s in stats.get("skills", [])}
    for skill_stat in brief.skills:
        exp = expected_skills.get(skill_stat.skill)
        if not exp:
            issues.append(f"Unexpected skill in brief: {skill_stat.skill}")
            continue
        if skill_stat.count != exp["count"]:
            issues.append(
                f"Skill {skill_stat.skill} count mismatch: got {skill_stat.count}, expected {exp['count']}"
            )
        if abs(skill_stat.share_pct - exp["share_pct"]) > 0.15:
            issues.append(
                f"Skill {skill_stat.skill} share_pct mismatch: got {skill_stat.share_pct}, expected {exp['share_pct']}"
            )

    expected_outlook = stats.get("outlook", {})
    if brief.outlook.label != expected_outlook.get("label"):
        issues.append(
            f"outlook.label mismatch: got {brief.outlook.label}, expected {expected_outlook.get('label')}"
        )
    if brief.outlook.boxes != expected_outlook.get("boxes"):
        issues.append(
            f"outlook.boxes mismatch: got {brief.outlook.boxes}, expected {expected_outlook.get('boxes')}"
        )

    served_from_cache = bool(stats.get("served_from_cache", False))
    evidence_ids = {str(ev.get("id") or "").strip() for ev in brief.evidence if ev.get("id")}
    for idx, insight in enumerate(brief.insights):
        if insight.n != len(insight.posting_ids):
            issues.append(
                f"insight[{idx}].n ({insight.n}) != len(posting_ids) ({len(insight.posting_ids)})"
            )
        if evidence_ids:
            missing_ids = [pid for pid in insight.posting_ids if pid not in evidence_ids]
            if missing_ids:
                issues.append(
                    f"insight[{idx}] cites unknown posting_ids not in evidence: {missing_ids[:5]}"
                )
        if insight.n < 10 and insight.confidence != "Low":
            issues.append(f"insight[{idx}] has n={insight.n} (<10) so confidence must be Low")
        if insight.confidence == "High" and insight.n < 30:
            issues.append(f"insight[{idx}] has n={insight.n} (<30) so confidence cannot be High")
        if served_from_cache and insight.confidence == "High":
            issues.append(f"insight[{idx}] cannot have High confidence when served from cache")

    known = _known_numbers_from_stats(stats)
    metric_pattern = re.compile(
        r"(?:[$₹£€]\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:[kKmMlL]|lakhs?)\b)?|\b\d+(?:\.\d+)?%|\b\d[\d,]*(?:\.\d+)?(?:\s?(?:[kKmMlL]|lakhs?)\b|\b))"
    )
    prose_blocks = [
        brief.summary,
        brief.outlook.reason,
        brief.recommendations.target_band,
        *[ins.text for ins in brief.insights],
    ]
    for block in prose_blocks:
        for match in metric_pattern.findall(block):
            val = _parse_prose_number(match)
            if val is None:
                continue
            has_currency = any(c in match for c in "$₹£€")
            has_pct = "%" in match
            if 2020 <= val <= 2035 and not has_pct and not has_currency:
                continue
            if val in _STANDARD_PROSE_CONSTANTS and not has_pct and not has_currency:
                continue
            if not _matches_known(val, known):
                issues.append(f"Unverified number '{match}' in brief text")

    return issues


def render_brief_markdown(brief: Brief, request: dict[str, Any]) -> str:
    """Render a Brief and HiringRequest into clean Markdown."""
    role = request.get("role", "Target Role")
    location = request.get("location", "") or "Unspecified location"
    sal = brief.salary

    lines = [
        f"# Talent Market Brief: {role} ({location})",
        "",
        "## Executive Summary",
        brief.summary,
        "",
        "## Hiring Outlook",
        f"- **Outlook:** {brief.outlook.label} ({brief.outlook.boxes}/5, score {brief.outlook.score})",
        f"- **Reason:** {brief.outlook.reason}",
        "",
        "## Compensation Band",
        f"- **Currency:** {sal.currency}",
        f"- **Disclosed:** {sal.disclosed_count}/{sal.total_count} postings ({sal.disclosure_pct}%)",
    ]
    if sal.median is not None:
        lines.extend(
            [
                f"- **Median:** {_format_money(sal.median, sal.currency)}",
                f"- **IQR (25th-75th):** {_format_money(sal.q25, sal.currency)} - {_format_money(sal.q75, sal.currency)}",
                f"- **Range:** {_format_money(sal.min, sal.currency)} - {_format_money(sal.max, sal.currency)}",
            ]
        )
    if sal.predicted_excluded_count:
        lines.append(f"- **Predicted salaries excluded:** {sal.predicted_excluded_count}")

    lines.extend(["", "## Top Skills"])
    for skill in brief.skills[:10]:
        lines.append(f"- **{skill.skill}:** {skill.count} postings ({skill.share_pct}%)")

    lines.extend(["", "## Market Insights"])
    for ins in brief.insights:
        lines.append(f"- [{ins.confidence} | n={ins.n}] {ins.text}")

    lines.extend(
        [
            "",
            "## Recommendations",
            f"- **Recommended Titles:** {', '.join(brief.recommendations.recommended_titles)}",
            f"- **Target Band:** {brief.recommendations.target_band}",
            f"- **Top Skills:** {', '.join(brief.recommendations.top_skills)}",
            f"- **JD Opener:** {brief.recommendations.jd_opener}",
            "",
            "## Run Notes",
        ]
    )
    for note in brief.run_notes:
        lines.append(f"- {note}")

    if brief.evidence:
        lines.extend(["", "## Evidence Citations"])
        for ev in brief.evidence[:5]:
            title = str(ev.get("title") or "Untitled role").strip()
            company = str(ev.get("company") or "Unknown company").strip()
            url = str(ev.get("redirect_url") or "").strip()
            if url:
                lines.append(f"- **{title}** — {company} ([link]({url}))")
            else:
                lines.append(f"- **{title}** — {company}")

    return "\n".join(lines) + "\n"
