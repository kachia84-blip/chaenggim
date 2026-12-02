"""챙김 앱과 같은 기준으로 가족의 행사 참여 가능 여부를 판정한다."""

import re
from math import inf


def school_year(today):
    return today.year if today.month >= 3 else today.year - 1


def child_grade(birth_year, year):
    grade = year - birth_year - 6
    return None if grade > 12 else max(0, grade)


def grade_label(grade):
    if grade == 0:
        return "미취학"
    if grade <= 6:
        return f"초{grade}"
    if grade <= 9:
        return f"중{grade - 6}"
    return f"고{grade - 9}"


def child_fit_text(grade, together):
    label = grade_label(grade)
    if not together:
        return f"{label} 가능"
    # 일·삼·육·칠·팔과 미취학의 끝 글자에는 받침이 있다.
    particle = "과" if label[-1] in "13678학" else "와"
    return f"{label}{particle} 함께"


def target_grades(text):
    grades = re.search(
        r"(?:초\s*등(?:\s*학\s*[교생])?|초)\s*([1-6])\s*(?:학\s*년\s*)?"
        r"(?:[~-]\s*([1-6])|이\s*상)|(고\s*학\s*년)|(저\s*학\s*년)|(\(\s*전\s*학\s*년\s*\))",
        text,
    )
    if grades:
        if grades[1]:
            return int(grades[1]), int(grades[2] or 6)
        if grades[3]:
            return 4, 6
        if grades[4]:
            return 1, 3
        return 1, 6
    group = re.search(r"(초\s*등)|청\s*소\s*년|중\s*학|고\s*등", text)
    if group:
        return (1, 6) if group[1] else (7, 12)
    return None


def target_ages(text):
    ages = re.search(r"([0-9]+)\s*[~-]\s*([0-9]+)\s*세|([0-9]+)\s*세\s*(이\s*상|미\s*만|이\s*하)", text)
    if not ages:
        return None
    if ages[1]:
        return int(ages[1]), int(ages[2])
    age = int(ages[3])
    limit = re.sub(r"\s", "", ages[4])
    if limit == "이상":
        return age, inf
    return 0, age - 1 if limit == "미만" else age


def in_audience_range(value, bounds):
    return bounds is None or (value is not None and bounds[0] <= value <= bounds[1])


def family_fit(item, person, today):
    target = (item.get("target") or "").strip()
    if re.match(r"제한\s*없음|누\s*구\s*나", target):
        target = re.sub(r"\([^()]*[0-9][^()]*\)", "", target)
    prefix = re.match(r"\s*(\([^()]*\))", item.get("title") or "")
    text = (target + " " + (prefix[1] if prefix else "")).strip()
    if not text:
        return True, ""

    adult = re.search(r"성\s*인|누\s*구|제한\s*없음|일\s*반|전\s*체|시\s*민|구\s*민|어\s*른|직\s*장\s*인", text)
    if not adult and re.search(r"외\s*국\s*인|다\s*문\s*화", text):
        return False, ""

    grades = target_grades(text)
    ages = target_ages(text)
    birth_match = re.search(r"([0-9]{4})\s*년\s*생\s*[~-]\s*([0-9]{4})\s*년\s*생", text)
    births = sorted(map(int, birth_match.groups())) if birth_match else None
    preschool = re.search(r"유\s*아|미\s*취\s*학|키\s*즈\s*카\s*페", text)
    children = re.search(r"어\s*린\s*이|아\s*동", text)
    family = re.search(r"가\s*족", text)
    youth = re.search(r"청\s*년", text)
    child_only = grades or births or preschool or children
    eligible_ages = ages
    if preschool:
        minimum, maximum = ages or (0, 7)
        eligible_ages = minimum, min(maximum, 7)
    elif ages is None and children and not re.search(r"[0-9]", text):
        eligible_ages = 0, 13
    elif youth:
        minimum, maximum = ages or (19, 39)
        eligible_ages = max(minimum, 19), min(maximum, 39)

    no_children = person.get("child") == "없음"
    birth_years = [] if no_children else person.get("childBirthYears") or []
    parent_birth = person.get("birthYear")
    parent_age = today.year - parent_birth if parent_birth else None
    if parent_age is None and not birth_years and (not no_children or not child_only):
        return True, ""

    adult_fits = bool(adult) and (parent_age is None or in_audience_range(parent_age, ages))
    parent_fits = adult_fits or (not child_only and in_audience_range(parent_age, eligible_ages))
    mentions_children = family or children or re.search(r"초\s*등", text)
    child_requirements = mentions_children if adult_fits else child_only or eligible_ages or family
    if child_requirements:
        school = school_year(today)
        grade_offset = 1 if grades and "예비" in text else 0
        together = adult_fits or bool(re.search(r"가\s*족|보\s*호\s*자|부\s*모|동\s*반", text))
        for birth_year in birth_years:
            grade = child_grade(birth_year, school)
            if grade is None:
                continue
            # 예비 학년은 다음 학년으로 판정하고 표시는 현재 학년을 쓴다.
            comparison_grade = grade + grade_offset
            if (comparison_grade <= 12 and in_audience_range(comparison_grade, grades)
                    and in_audience_range(today.year - birth_year, eligible_ages)
                    and in_audience_range(birth_year, births)):
                return True, child_fit_text(grade, together)
    return parent_fits, ""
