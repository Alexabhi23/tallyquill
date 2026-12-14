from app.analytics import (
    annualize_salary,
    assemble_brief,
    canonicalize_skill,
    compute_confidence,
    compute_outlook,
    compute_stats,
    dedupe_postings,
    filter_relevant_postings,
    render_brief_markdown,
    verify_brief_numbers,
)
from app.schemas import BriefDraft, InsightDraft
from app.tools import country_from_location, normalize_adzuna_country


def test_dedupe_postings_by_id_and_normalized_key():
    postings = [
        {"id": "1", "title": "Data Analyst", "company": "Acme Corp", "city": "Bengaluru"},
        {"id": "1", "title": "Data Analyst", "company": "Acme Corp", "city": "Bengaluru"},
        {"id": "2", "title": "  data   analyst ", "company": "ACME CORP", "city": "bengaluru"},
        {"id": "3", "title": "Data Analyst", "company": "Beta Inc", "city": "Mumbai"},
    ]
    deduped = dedupe_postings(postings)
    assert [p["id"] for p in deduped] == ["1", "3"]


def test_annualize_salary_periods_currency_and_predicted_exclusion():
    hourly_usd = annualize_salary(50, 60, "hourly", "0", "USD", "USD")
    assert hourly_usd["is_disclosed"] is True
    assert hourly_usd["predicted_excluded"] is False
    assert hourly_usd["annual_min"] == 104000.0
    assert hourly_usd["annual_max"] == 124800.0
    assert hourly_usd["annual_mid"] == 114400.0

    monthly_inr_to_usd = annualize_salary(70000, 140000, "monthly", "0", "INR", "USD")
    assert monthly_inr_to_usd["is_disclosed"] is True
    assert monthly_inr_to_usd["annual_min"] == 10000.0
    assert monthly_inr_to_usd["annual_max"] == 20000.0
    assert monthly_inr_to_usd["annual_mid"] == 15000.0

    predicted = annualize_salary(100000, 120000, "annual", "1", "USD", "USD")
    assert predicted["is_disclosed"] is False
    assert predicted["predicted_excluded"] is True
    assert predicted["annual_mid"] is None


def test_canonicalize_skill_variants():
    assert canonicalize_skill("postgres") == "PostgreSQL"
    assert canonicalize_skill("PostgreSQL") == "PostgreSQL"
    assert canonicalize_skill("py") == "Python"
    assert canonicalize_skill("python3") == "Python"
    assert canonicalize_skill("k8s") == "Kubernetes"
    assert canonicalize_skill("powerbi") == "Power BI"
    assert canonicalize_skill("React.js") == "React"
    assert canonicalize_skill("amazon web services") == "AWS"


def test_compute_confidence_tiers_and_cache_downgrade():
    assert compute_confidence(35, 0.80, served_from_cache=False) == "High"
    assert compute_confidence(35, 0.65, served_from_cache=False) == "Medium"
    assert compute_confidence(15, 0.90, served_from_cache=False) == "Medium"
    assert compute_confidence(9, 0.95, served_from_cache=False) == "Low"

    assert compute_confidence(35, 0.80, served_from_cache=True) == "Medium"
    assert compute_confidence(15, 0.90, served_from_cache=True) == "Low"
    assert compute_confidence(5, 0.90, served_from_cache=True) == "Low"


def test_compute_outlook_deterministic_tiers():
    favourable = compute_outlook(
        {
            "total_count": 45,
            "top3_employer_share": 0.15,
            "fresh_14d_pct": 90.0,
            "salary": {
                "total_count": 45,
                "disclosure_pct": 70.0,
                "median": 100000.0,
                "q25": 90000.0,
                "q75": 115000.0,
            },
        }
    )
    assert favourable["label"] == "Favourable"
    assert favourable["boxes"] == 2

    competitive = compute_outlook(
        {
            "total_count": 20,
            "top3_employer_share": 0.40,
            "fresh_14d_pct": 50.0,
            "salary": {
                "total_count": 20,
                "disclosure_pct": 30.0,
                "median": 100000.0,
                "q25": 75000.0,
                "q75": 130000.0,
            },
        }
    )
    assert competitive["label"] == "Competitive"
    assert competitive["boxes"] == 3

    hard = compute_outlook(
        {
            "total_count": 4,
            "top3_employer_share": 0.90,
            "fresh_14d_pct": 10.0,
            "salary": {
                "total_count": 4,
                "disclosure_pct": 0.0,
                "median": None,
                "q25": None,
                "q75": None,
            },
        }
    )
    assert hard["label"] == "Hard to fill"
    assert hard["boxes"] == 5


def test_verify_brief_numbers_valid_and_mismatch():
    postings = [
        {
            "id": f"p{i}",
            "title": "Data Analyst",
            "company": f"Co{i}",
            "city": "Austin",
            "location": "Austin, TX",
            "description": "Requires Python, SQL, and Tableau.",
            "salary_min": 90000,
            "salary_max": 110000,
            "salary_is_predicted": "0",
            "salary_period": "annual",
            "source_currency": "USD",
            "created": "2026-12-10T00:00:00Z",
            "redirect_url": f"https://example.com/{i}",
        }
        for i in range(12)
    ]
    stats = compute_stats(postings, [], {"role": "Data Analyst", "currency": "USD"})
    ids = [p["id"] for p in postings]
    draft = BriefDraft(
        summary="Analyzed 12 postings with a median salary of $100,000 and 100% disclosure.",
        insight_drafts=[
            InsightDraft(
                text="SQL appears in 100% of the 12 sampled postings.",
                posting_ids=ids,
                agreement_pct=1.0,
            )
        ],
        recommended_titles=["Data Analyst", "Analytics Engineer"],
        jd_opener="We are hiring a Data Analyst fluent in SQL and Python.",
        outlook_reason="Moderate volume with full pay transparency.",
    )
    brief = assemble_brief(draft, stats, postings, run_notes=["Test run"])
    assert verify_brief_numbers(brief, stats) == []

    bad_brief = brief.model_copy(deep=True)
    bad_brief.salary.median = 999999.0
    bad_brief.insights[0].n = 99
    bad_brief.summary = "Median salary is $888,000 across 12 postings."
    errors = verify_brief_numbers(bad_brief, stats)
    assert any("salary.median mismatch" in e for e in errors)
    assert any("insight[0].n" in e for e in errors)
    assert any("888,000" in e for e in errors)


def test_country_from_location_and_normalize():
    assert country_from_location("Remote in UK") == "gb"
    assert country_from_location("Remote in Toronto") == "ca"
    assert country_from_location("Bengaluru, IN") == "in"
    assert country_from_location("United Kingdom") == "gb"
    assert country_from_location("Austin, Indiana") == "us"
    assert normalize_adzuna_country("uk") == "gb"
    assert normalize_adzuna_country("invalid", "Remote in Toronto") == "ca"


def test_filter_relevant_postings_returns_empty_when_off_topic():
    postings = [
        {
            "id": "1",
            "title": "Pastry Chef",
            "description": "Bake croissants and sourdough bread every morning.",
        },
        {
            "id": "2",
            "title": "Forklift Operator",
            "description": "Operate warehouse machinery and load pallets.",
        },
    ]
    assert filter_relevant_postings(postings, ["Data Analyst"], "Data Analyst") == []


def test_assemble_brief_strips_hallucinated_posting_ids():
    postings = [
        {
            "id": "real-1",
            "title": "Data Analyst",
            "company": "Acme",
            "location": "Austin, TX",
            "description": "Python and SQL required.",
            "salary_min": 90000,
            "salary_max": 110000,
            "salary_is_predicted": "0",
            "salary_period": "annual",
            "source_currency": "USD",
            "created": "2026-12-10T00:00:00Z",
            "redirect_url": "https://example.com/1",
        }
    ]
    stats = compute_stats(postings, [], {"role": "Data Analyst", "currency": "USD"})
    draft = BriefDraft(
        summary="Analyzed 1 postings with median $100,000.",
        insight_drafts=[
            InsightDraft(
                text="SQL is required in 1 posting.",
                posting_ids=["fake-1", "fake-2"],
                agreement_pct=1.0,
            ),
            InsightDraft(
                text="Python is required in 1 posting.",
                posting_ids=["real-1", "fake-3", "real-1"],
                agreement_pct=1.0,
            ),
        ],
        recommended_titles=["Data Analyst"],
        jd_opener="Hiring a Data Analyst.",
        outlook_reason="Low sample size.",
    )
    brief = assemble_brief(draft, stats, postings, run_notes=[])
    assert brief.insights[0].posting_ids == []
    assert brief.insights[0].n == 0
    assert brief.insights[1].posting_ids == ["real-1"]
    assert brief.insights[1].n == 1


def test_verify_brief_numbers_small_count_drift_and_prose_constants():
    postings = [
        {
            "id": f"p{i}",
            "title": "Data Analyst",
            "company": f"Co{i}",
            "city": "Austin",
            "location": "Austin, TX",
            "description": "Requires Python and SQL.",
            "salary_min": 1200000,
            "salary_max": 1200000,
            "salary_is_predicted": "0",
            "salary_period": "annual",
            "source_currency": "USD",
            "created": "",
            "redirect_url": f"https://example.com/{i}",
        }
        for i in range(5)
    ]
    stats = compute_stats(postings, [], {"role": "Data Analyst", "currency": "USD"})
    assert stats["fresh_14d_pct"] == 0.0
    ids = [p["id"] for p in postings]
    valid_draft = BriefDraft(
        summary="Analyzed 5 postings over the last 30 days with $1.2M median (25th-75th percentile).",
        insight_drafts=[
            InsightDraft(
                text="SQL appears in 5 postings (100%).",
                posting_ids=ids,
                agreement_pct=1.0,
            )
        ],
        recommended_titles=["Data Analyst"],
        jd_opener="Hiring Data Analyst.",
        outlook_reason="Small sample over last 30 days.",
    )
    valid_brief = assemble_brief(valid_draft, stats, postings, run_notes=[])
    assert verify_brief_numbers(valid_brief, stats) == []

    drifted_brief = valid_brief.model_copy(deep=True)
    drifted_brief.summary = "Analyzed 6 postings over the last 30 days."
    drift_errors = verify_brief_numbers(drifted_brief, stats)
    assert any("Unverified number '6'" in e for e in drift_errors)

    md = render_brief_markdown(valid_brief, {"role": "Data Analyst", "location": "Austin, TX"})
    assert "## Evidence Citations" in md
    assert "https://example.com/0" in md
