import operator
from typing import Annotated, Any, Literal, TypedDict

from pydantic import BaseModel, Field


class HiringRequest(BaseModel):
    role: str
    location: str = ""
    seniority: str = "mid"
    remote: str = "any"
    currency: str = "USD"


class ClarityCheck(BaseModel):
    is_clear: bool
    questions: list[str] = Field(default_factory=list)
    question_suggestions: list[list[str]] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)


class SearchPlan(BaseModel):
    titles: list[str]
    location: str
    country: str = "us"
    date_range_days: int = 30
    target_n: int = 40
    approved: bool = False


class PostingExtraction(BaseModel):
    posting_id: str
    relevant: bool = True
    skills: list[str] = Field(default_factory=list)
    seniority: str = "mid"
    remote_type: str = "onsite"


class BatchExtraction(BaseModel):
    items: list[PostingExtraction]


class InsightDraft(BaseModel):
    text: str
    posting_ids: list[str]
    agreement_pct: float = 0.8


class BriefDraft(BaseModel):
    summary: str
    insight_drafts: list[InsightDraft]
    recommended_titles: list[str]
    jd_opener: str
    outlook_reason: str


class Insight(BaseModel):
    text: str
    confidence: Literal["High", "Medium", "Low"]
    n: int
    posting_ids: list[str]


class SalaryStats(BaseModel):
    currency: str
    min: float | None = None
    q25: float | None = None
    median: float | None = None
    q75: float | None = None
    max: float | None = None
    disclosed_count: int = 0
    total_count: int = 0
    disclosure_pct: float = 0.0
    predicted_excluded_count: int = 0
    fx_rates: dict[str, float] = Field(default_factory=dict)


class SkillStat(BaseModel):
    skill: str
    count: int
    share_pct: float
    posting_ids: list[str]


class Recommendations(BaseModel):
    recommended_titles: list[str]
    target_band: str
    top_skills: list[str]
    jd_opener: str


class Outlook(BaseModel):
    label: Literal["Favourable", "Competitive", "Hard to fill"]
    score: float
    boxes: int
    reason: str
    factors: dict[str, float] = Field(default_factory=dict)


class Brief(BaseModel):
    summary: str
    insights: list[Insight]
    recommendations: Recommendations
    outlook: Outlook
    salary: SalaryStats
    skills: list[SkillStat]
    evidence: list[dict[str, Any]] = Field(default_factory=list)
    run_notes: list[str] = Field(default_factory=list)


class TallyquillState(TypedDict, total=False):
    user_id: str
    run_id: str
    auth_token: str
    request: dict[str, Any]
    questions: list[str]
    question_suggestions: list[list[str]]
    answers: list[str]
    plan: dict[str, Any]
    raw_postings: list[dict[str, Any]]
    postings: list[dict[str, Any]]
    retries: int
    batch_results: Annotated[list[dict[str, Any]], operator.add]
    stats: dict[str, Any]
    brief: dict[str, Any]
    run_notes: Annotated[list[str], operator.add]
    errors: list[str]
    clarity_ok: bool
    verify_retries: int
    verify_feedback: str
    served_from_cache: bool
