from plan_the_views import plan_text, rules_text


def test_every_view_has_a_written_plan_and_the_shared_rules_say_only_the_off_ramp_changes():
    for v in ("v1", "v2", "v3", "v4", "v5", "v6"):
        text = plan_text(v)
        assert "The plan" in text or "plan adds" in text
        assert "## " not in text                                  # one view's section, not the next one's
    rules = rules_text()
    assert rules.startswith("- Only the exit off-ramp changes.")
    assert "stay exactly as they are, and stay in use" in rules
