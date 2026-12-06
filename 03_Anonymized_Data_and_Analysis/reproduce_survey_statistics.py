"""Reproduce the survey report's descriptive statistics from the anonymized workbook.

Install openpyxl with `python -m pip install openpyxl`, then run
`python reproduce_survey_statistics.py` from any directory.
"""

from collections import Counter
from pathlib import Path
from statistics import mean, median, stdev, variance

from openpyxl import load_workbook


ITEMS = {
    "Q1": 2, "Q2": 3, "Q3": 4, "Q5": 6, "Q6": 7, "Q7": 8,
    "Q8": 9, "Q9": 10, "Q10a": 11, "Q10b": 12, "Q10c": 13,
}
SCALES = {
    "Preparation": ("Q1", "Q2", "Q3"),
    "In-run reminders": ("Q5", "Q6", "Q7"),
    "Post-run feedback": ("Q8",),
    "AI assistant": ("Q9",),
    "Overall": ("Q10a", "Q10b", "Q10c"),
}
RATING_LABELS = {"Very satisfied": 7, "Very helpful": 7, "Willing": 7, "Just right": 4}


def score(value):
    if value in RATING_LABELS:
        return RATING_LABELS[value]
    rating = int(value)
    if rating not in range(1, 8):
        raise ValueError(f"Rating outside 1–7: {value!r}")
    return rating


def print_statistics(label, values):
    print(f"{label:<20} {mean(values):>5.2f} {stdev(values):>5.2f} "
          f"{median(values):>6.2f}   {min(values):.2f}–{max(values):.2f}")


def main():
    workbook_path = Path(__file__).with_name("STRIDE_Anonymized_Questionnaire_Responses.xlsx")
    workbook = load_workbook(workbook_path, read_only=True, data_only=True)
    try:
        rows = list(workbook["English Translation"].iter_rows(min_row=2, values_only=True))
    finally:
        workbook.close()

    ratings = {name: [score(row[index]) for row in rows] for name, index in ITEMS.items()}
    print(f"Respondents: {len(rows)}")
    durations = [row[1] for row in rows]
    print(f"Completion time: {min(durations)}–{max(durations)} s (median {median(durations):g} s)")
    print(f"\n{'Item or stage':<20}  Mean    SD Median   Range")
    for item, values in ratings.items():
        print_statistics(item, values)

    stage_scores = {
        name: [mean(values) for values in zip(*(ratings[item] for item in items))]
        for name, items in SCALES.items()
    }
    for name, values in stage_scores.items():
        print_statistics(name, values)

    stage_gaps = [
        preparation - in_run
        for preparation, in_run in zip(stage_scores["Preparation"], stage_scores["In-run reminders"])
    ]
    print(f"Preparation rated higher than in-run reminders: {sum(gap > 0 for gap in stage_gaps)}/{len(rows)}")

    channels = Counter(channel for row in rows for channel in row[5].split(" / "))
    print(f"\nReminder channel counts (multi-select): {dict(channels)}")
    print(f"Multiple reminder channels selected: {sum(' / ' in row[5] for row in rows)}/{len(rows)}")

    distribution = Counter(value for item in ratings.values() for value in item)
    print(f"Rating counts (1–7): {[distribution[score] for score in range(1, 8)]}")
    print(f"Ratings of 5 or above: {sum(distribution[score] for score in range(5, 8))}/{sum(distribution.values())}")
    totals = [sum(values) for values in zip(*ratings.values())]
    alpha = len(ratings) / (len(ratings) - 1) * (1 - sum(variance(item) for item in ratings.values()) / variance(totals))
    print(f"Cronbach's alpha (exploratory): {alpha:.2f}")
    commented = sum(any(str(value).strip().lower() != "none" for value in row[14:17] if value) for row in rows)
    print(f"Respondents who provided an open-ended comment: {commented}/{len(rows)}")


if __name__ == "__main__":
    main()
