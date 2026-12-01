from collections import Counter


def select_pilot(inventory):
    candidates = [source for source in inventory if not source.duplicate_of
                  and source.examination == "NEET" and source.year == 2026
                  and source.session == "re_examination"]
    named = [source for source in candidates if source.filename.lower() == "re-neet-2026.pdf"]
    if len(named) == 1:
        return named[0]
    if len(candidates) == 1:
        return candidates[0]
    return None


def failures(source, questions, diagnostics):
    problems = []
    by_number = {question.question_number: question for question in questions}
    if (source.pages, source.expected_questions, source.observed_question_count) != (156, 180, 180):
        problems.append("Pilot source should contain 156 pages and 180 declared and numbered questions.")
    if source.answer_key_pages != [87] or source.solution_pages != list(range(88, 157)):
        problems.append("Pilot source headings should put the key on 87 and solutions on 88–156.")
    if len(questions) != 180 or set(by_number) != set(range(1, 181)) or any(diagnostics.values()):
        problems.append(f"Pilot numbering or page structure does not reconcile: {diagnostics}.")
    if Counter(question.subject for question in questions) != {"Physics": 45, "Chemistry": 45, "Biology": 90}:
        problems.append("Pilot subject totals do not match the source.")
    if any(not question.verification_status.structurally_validated for question in questions):
        problems.append("Some pilot questions did not pass structural validation.")
    if any(not question.worked_solution or not question.answer_key_source for question in questions):
        problems.append("Some pilot questions lack anchor-matched key or solution evidence.")
    if not {1, 4, 7, 39, 48, 43, 128, 132}.issubset(by_number):
        return problems + ["At least one required regression question is missing."]
    one, four, seven, thirty_nine, forty_eight = (by_number[number] for number in (1, 4, 7, 39, 48))
    if one.question_text_complete or not any(asset.context == "question" for asset in one.mathematical_expressions):
        problems.append("Q1 must retain source vector equation images and incomplete stem text.")
    for question in (four, seven, forty_eight):
        if len(question.answer_options) != 4 or any(
            not any(asset.kind == "graphic_option" for asset in option.assets)
            for option in question.answer_options
        ):
            problems.append(f"Q{question.question_number} lacks one or more independently retained graphical options.")
    if seven.source_page_numbers != [6, 7] or [asset.page for asset in seven.original_question_image_assets] != [6, 7]:
        problems.append("Q7 should preserve two ordered original crops from pages 6 and 7.")
    if "corrupted_question_text" not in {issue.code for issue in thirty_nine.extraction_warnings}:
        problems.append("Q39 source corruption was not flagged.")
    if not any(asset.kind == "graphic" and asset.context == "question" for asset in forty_eight.diagram_assets):
        problems.append("Q48 lacks the separate chemical structure in the statement.")
    if by_number[43].answer_status != "dropped" or by_number[128].correct_options != ["B", "D"] or (
        by_number[132].answer_status != "unavailable"
    ):
        problems.append("Pilot dropped, multiple accepted and unavailable answer states did not reconcile.")
    return problems
