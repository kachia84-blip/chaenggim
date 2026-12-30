"use strict";

// 날짜 · 서울 달력의 날짜를 정수로 계산한다.
const DAY_MS = 86_400_000;
const SEOUL_OFFSET = 9 * 60 * 60 * 1000;
const seoul = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
});
const koreanDate = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "UTC", month: "long", day: "numeric", weekday: "long"
});
const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
const koreanTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit", hourCycle: "h23"
});

function dayNumber(date) {
  return Date.parse(date + "T00:00:00Z") / DAY_MS;
}

function seoulDay(now = Date.now()) {
  const parts = Object.fromEntries(seoul.formatToParts(now).map(({ type, value }) => [type, value]));
  return dayNumber(parts.year + "-" + parts.month + "-" + parts.day);
}

function dayDate(day) {
  return new Date(day * DAY_MS);
}

function dateParts(day) {
  const date = dayDate(day);
  return [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
}

function dateLabel(day) {
  const [, month, date] = dateParts(day);
  return month + "월 " + date + "일";
}

function periodLabel(start, end) {
  if (start === end) return dateLabel(start);
  const [year, month] = dateParts(start);
  const [endYear, endMonth, endDate] = dateParts(end);
  if (year !== endYear) return dateLabel(start) + "~" + endYear + "년 " + dateLabel(end);
  return dateLabel(start) + "~" + (month === endMonth ? endDate + "일" : dateLabel(end));
}

function dDay(distance, todayLabel = "오늘 마감") {
  return distance === 0 ? todayLabel : "D-" + distance;
}

function openingDate(value) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return { day: dayNumber(value), time: null };
  }
  const time = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : value + "+09:00");
  return Number.isFinite(time) ? { day: seoulDay(time), time } : null;
}

function opensLater(opening, today, now) {
  return opening.day >= today && (opening.time === null || opening.time >= now);
}

function applicationStart(item) {
  const { applyStart, applyStartTime } = item;
  return openingDate(applyStart && applyStartTime ? applyStart + "T" + applyStartTime : applyStart);
}

function applicationStartsLater(start, today, now) {
  return start && (start.day > today || (start.day === today && start.time !== null && start.time > now));
}

function compareApplicationStarts(first, second) {
  const a = first.applyOpening;
  const b = second.applyOpening;
  return (a?.day ?? -Infinity) - (b?.day ?? -Infinity) || (a?.time ?? 0) - (b?.time ?? 0);
}

// 데이터 불러오기 · 일부 파일이 실패해도 받은 일정은 표시한다.
const eventDataKeys = ["events", "seoul_events"];
const dataKeys = ["picks", "benefits", "taxes", ...eventDataKeys, "tips", "dormant", "yearend"];
const data = Object.fromEntries(dataKeys.map(key => [key, []]));
const failed = new Set();
let pendingLoads = 0;
let districtCentres = null;
let eventMetaLoad;
let seatStatusTime = "";

async function readData(key, allowMissing = false) {
  let response;
  try {
    response = await fetch("./data/" + key + ".json", { cache: "no-cache" });
  } catch (error) {
    if (allowMissing && error instanceof TypeError) return null;
    throw error;
  }
  if (allowMissing && response.status === 404) return null;
  if (!response.ok) throw new Error("일정을 불러오지 못했어요.");
  const items = await response.json();
  if (!Array.isArray(items)) throw new Error("일정 형식을 확인해 주세요.");
  return items;
}

async function readEventMeta() {
  try {
    const response = await fetch("./data/meta.json", { cache: "no-cache" });
    if (!response.ok) return;
    const { updated } = await response.json();
    const time = Date.parse(updated);
    if (Number.isFinite(time)) {
      seatStatusTime = new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit", hour12: true
      }).format(time);
    }
  } catch {
    // 갱신 시각을 받지 못하면 표시하지 않는다.
  }
}

async function readBenefits(sido) {
  const [national, local] = await Promise.all([
    readData("benefits/전국", true),
    sido ? readData("benefits/" + encodeURIComponent(sido), true) : null
  ]);
  const regional = (local ?? []).map(item => ({ ...item, sido }));
  if (national !== null) return [...national, ...regional].map(prepareBenefit);

  const samples = (await readData("benefits")).flatMap(item => {
    const sampleRegions = item.cond?.sido ?? [];
    if (!item.sample || (sampleRegions.length && (local !== null || !sampleRegions.includes(sido)))) return [];
    return [{ ...item, sido: sampleRegions.length ? sido : item.sido }];
  });
  return [...samples, ...regional].map(prepareBenefit);
}

async function loadData(keys = dataKeys) {
  const sido = benefitSido();
  pendingLoads++;
  render();
  eventMetaLoad ??= readEventMeta();
  const [results] = await Promise.all([
    Promise.allSettled(keys.map(key =>
      key === "benefits" ? readBenefits(sido) : readData(key, key === "seoul_events" || key === "yearend"))),
    eventMetaLoad
  ]);
  results.forEach((result, index) => {
    const key = keys[index];
    if (key === "benefits" && sido !== benefitSido()) return;
    if (result.status === "fulfilled") {
      data[key] = result.value ?? [];
      failed.delete(key);
    } else {
      failed.add(key);
    }
  });
  pendingLoads--;
  render();
  scheduleRefresh();
}

function dataNotice(keys) {
  const missing = keys.filter(key => failed.has(key));
  if (!missing.length) return null;
  return el("div", "state", el("p", null, "일부 일정을 불러오지 못했어요."),
    button("다시 불러오기", "quiet-button text-button", () => loadData(missing)));
}

// 프로필 · 선택한 조건만 기기에 저장한다.
const PROFILE_KEY = "chaenggim.profile";
const DORMANT_KEY = "chaenggim.dormant";
const YEAREND_KEY = "chaenggim.yearend";
const regions = [
  "서울특별시", "부산광역시", "대구광역시", "인천광역시", "대전광역시",
  "울산광역시", "세종특별자치시", "경기도", "강원특별자치도", "충청북도", "충청남도",
  "전북특별자치도", "전남광주통합특별시", "경상북도", "경상남도", "제주특별자치도"
];
const profileSteps = ["나이·지역", "가구·집", "일·차"];
const nonOwnerHousing = ["전세", "월세", "부모님 집"];
const housingOptions = ["자가", ...nonOwnerHousing, "모름"];
const childOptions = ["있음", "없음", "모름"];
let profile = readSavedObject(PROFILE_KEY);
let dormantChecks = readSavedObject(DORMANT_KEY);
let yearendChecks = readSavedObject(YEAREND_KEY);
// 잠자는 돈은 해마다 새로 생기므로, 확인한 지 1년이 지나면 체크를 풀고 다시 알린다.
const dormantDue = new Set();
for (const [id, day] of Object.entries(dormantChecks)) {
  if (Date.now() - Date.parse(day) > 365 * 864e5) { dormantDue.add(id); delete dormantChecks[id]; }
}

function benefitSido() {
  return regions.includes(profile.sido) ? profile.sido : "";
}

function readSavedObject(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
  } catch {
    // 저장소를 사용할 수 없으면 조건 없이 표시한다.
  }
  return {};
}

function hasProfile() {
  return Object.values(profile).some(value => value != null && value !== "" && value !== "모름");
}

function childStatus(person) {
  return person.child ?? (person.household === "자녀있음" ? "있음" : "모름");
}

function schoolYear(today = seoulDay()) {
  const [year, month] = dateParts(today);
  return month >= 3 ? year : year - 1;
}

function childGrade(birthYear, year = schoolYear()) {
  const grade = year - birthYear - 6;
  return grade > 12 || !Number.isFinite(grade) ? null : Math.max(0, grade);
}

function hasChildGrade(today, first, last) {
  const year = schoolYear(today);
  return profile.childBirthYears?.some(birthYear => {
    const grade = childGrade(birthYear, year);
    return grade >= first && grade <= last;
  }) ?? false;
}

function gradeLabel(grade) {
  if (grade === 0) return "미취학";
  if (grade <= 6) return "초" + grade;
  if (grade <= 9) return "중" + (grade - 6);
  return "고" + (grade - 9);
}

const childGradeOptions = [
  [0, "미취학"],
  ...[["초등", 1, 6], ["중학", 7, 3], ["고등", 10, 3]].flatMap(([school, first, length]) =>
    Array.from({ length }, (_, index) => [first + index, `${school} ${index + 1}학년`]))
];

function field(label, input) {
  return el("label", "field", el("span", null, label), input);
}

function inputField(label, name, value, attributes) {
  const input = el("input");
  for (const [attribute, setting] of Object.entries(attributes)) input.setAttribute(attribute, setting);
  input.name = name;
  input.value = value ?? "";
  return field(label, input);
}

function selectField(label, name, value, choices, emptyLabel = "선택 안 함") {
  const select = el("select");
  select.name = name;
  const options = [["", emptyLabel], ...choices];
  for (const choice of options) {
    const [key, title] = Array.isArray(choice) ? choice : [choice, choice];
    const option = el("option", null, title);
    option.value = key;
    select.append(option);
  }
  select.value = String(value ?? "");
  if (select.selectedIndex < 0) select.value = "";
  return field(label, select);
}

function profileFields(step, draft) {
  if (step === 0) {
    return [
      inputField("태어난 해", "birthYear", draft.birthYear, {
        type: "number", min: 1900, max: dateParts(seoulDay())[0], inputmode: "numeric", placeholder: "1990"
      }),
      selectField("시·도", "sido", draft.sido, regions),
      inputField("시·군·구", "sigungu", draft.sigungu, { type: "text", maxlength: 30, placeholder: "강남구" })
    ];
  }
  if (step === 1) {
    const childField = selectField("자녀", "child", childStatus(draft), childOptions);
    const child = childField.querySelector("select");
    const [first, second] = draft.childBirthYears ?? [];
    const grades = [
      selectField("첫째 학년", "childGrade1", childGrade(first), childGradeOptions),
      selectField("둘째 학년 (선택)", "childGrade2", childGrade(second), childGradeOptions, "없음")
    ];
    const showGrades = () => {
      for (const field of grades) field.hidden = child.value !== "있음";
    };
    child.addEventListener("change", showGrades);
    showGrades();
    return [
      selectField("가구 형태", "household", draft.household, [
        ["1인", "1인 가구"], ["부부", "부부"], ["자녀있음", "자녀와 함께"], ["부모님과", "부모님과 함께"]
      ]),
      selectField("집", "housing", draft.housing, housingOptions),
      childField, ...grades,
      selectField("가구 소득", "incomeBand", draft.incomeBand, [
        ["모름", "모름"], ["중위50이하", "중위소득 50% 이하"], ["중위100이하", "중위소득 100% 이하"],
        ["중위150이하", "중위소득 150% 이하"], ["그이상", "중위소득 150% 초과"]
      ]),
      selectField("기초생활수급·차상위", "lowIncome", draft.lowIncome,
        [["true", "예"], ["false", "아니요"]], "모름")
    ];
  }
  return [
    selectField("일", "worker", draft.worker, ["직장인", "공무원", "자영업", "프리랜서", "없음"]),
    selectField("자동차 보유", "car", draft.car, [["true", "있음"], ["false", "없음"]])
  ];
}

function updateDraft(form, draft) {
  const values = new FormData(form);
  if (values.has("child")) {
    if (values.get("child") === "있음") {
      const year = schoolYear();
      draft.childBirthYears = [values.get("childGrade1"), values.get("childGrade2")]
        .filter(value => value).map(value => value === "0" ? year - 4 : year - Number(value) - 6);
    } else delete draft.childBirthYears;
    values.delete("childGrade1");
    values.delete("childGrade2");
  }
  for (const [key, raw] of values) {
    const value = raw.trim();
    if (key === "lowIncome") draft[key] = value ? value === "true" : null;
    else if (!value) delete draft[key];
    else if (key === "birthYear") draft[key] = Number(value);
    else if (key === "car") draft[key] = value === "true";
    else draft[key] = value;
    if (key === "housing") {
      if (value && value !== "모름") draft.homeless = nonOwnerHousing.includes(value);
      else if (!value && profile.housing == null && typeof profile.homeless === "boolean") {
        draft.homeless = profile.homeless;
      } else delete draft.homeless;
    }
  }
}

function openProfile() {
  showProfileStep(0, { ...profile });
}

function showProfileStep(step, draft) {
  const title = profileSteps[step];
  const progress = el("p", "row-meta", (step + 1) + " / " + profileSteps.length + "단계");
  const form = el("form", null);
  const error = el("p", "profile-error row-meta");
  error.setAttribute("role", "alert");
  error.hidden = true;
  const actions = el("div", "sheet-actions");
  if (step > 0) {
    actions.append(button("이전", "quiet-button", () => {
      updateDraft(form, draft);
      showProfileStep(step - 1, draft);
    }));
  }
  const last = step === profileSteps.length - 1;
  const submit = el("button", "action", last ? "저장" : "다음");
  submit.type = "submit";
  actions.append(submit);
  form.append(el("div", "fields", ...profileFields(step, draft)), error, actions);
  form.addEventListener("submit", event => {
    event.preventDefault();
    updateDraft(form, draft);
    if (!last) {
      showProfileStep(step + 1, draft);
      return;
    }
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(draft));
    } catch {
      error.hidden = false;
      error.textContent = "이 기기에 조건을 저장할 수 없어요.";
      return;
    }
    const previousSido = benefitSido();
    profile = draft;
    homeEventDay = null;
    benefitLimit = BENEFIT_PAGE_SIZE;
    sheet.close();
    if (benefitSido() !== previousSido) {
      data.benefits = [];
      loadData(["benefits"]);
    } else {
      render();
    }
  });
  showSheet(title, progress, form);
}

// 추천 · 프로필로 확인할 수 있는 조건과 추가로 확인할 조건을 구분한다.
const pickKinds = ["받는 돈", "아끼는 돈"];

function pickStatus(item, person, today = seoulDay()) {
  const who = item.who ?? {};
  const ageRestricted = who.ageMin != null || who.ageMax != null;
  const [year, month, day] = dateParts(today);
  const ages = [];
  if (Number.isInteger(person.birthYear) && person.birthYear > 0 && person.birthYear <= year) {
    const yearAge = year - person.birthYear;
    ages.push(yearAge);
    // 출생연도만 저장하므로 생일에 따라 자격이 갈리는 경우는 확인이 필요하다.
    if (yearAge > 0 && !who.ageByYear && (month !== 12 || day !== 31)) ages.push(yearAge - 1);
  }
  const ageMin = who.ageMin ?? -Infinity;
  const ageMax = who.ageMax ?? Infinity;
  const possibleAge = ages.some(age => age >= ageMin && age <= ageMax + (who.ageAdjustmentMax ?? 0));
  const confirmedAge = ages.length && ages.every(age => age >= ageMin && age <= ageMax);
  const child = childStatus(person);
  const known = value => value != null && value !== "" && value !== "모름";
  const conditions = [
    [who.workers?.length || who.excludeWorkers?.length, known(person.worker),
      (!who.workers?.length || who.workers.includes(person.worker)) && !who.excludeWorkers?.includes(person.worker)],
    [who.lowIncomeOnly, typeof person.lowIncome === "boolean", person.lowIncome === true],
    [who.sido?.length, known(person.sido), who.sido?.includes(person.sido)],
    [who.excludeSigungu?.length, known(person.sigungu),
      !who.excludeSigungu?.some(area => person.sigungu?.split(/\s+/).includes(area))],
    [who.car, typeof person.car === "boolean", person.car === true],
    [who.housing?.length, known(person.housing), who.housing?.includes(person.housing)],
    [who.needsChild, known(child), child === "있음"]
  ];
  if (ageRestricted && ages.length && !possibleAge) return "no";
  if (conditions.some(([required, answered, matches]) => required && answered && !matches)) return "no";
  // 가구의 중위소득 구간만으로 제도별 급여·소득인정액·재산 한도를 확인할 수 없다.
  // eligibilityNote는 신청 방법 안내라서 그것만으로 "확인 필요"로 내리지 않는다.
  if ((who.incomeCapped && !who.lowIncomeOnly) ||
      (ageRestricted && !confirmedAge) ||
      conditions.some(([required, answered]) => required && !answered)) return "check";
  return "ok";
}

function visiblePicks(today) {
  return data.picks.map(item => ({ ...item, status: pickStatus(item, profile, today) }))
    .filter(item => item.status !== "no")
    .sort((first, second) => Number(first.status === "check") - Number(second.status === "check") ||
      (second.yearlyWon ?? -1) - (first.yearlyWon ?? -1));
}

function tabLink(tab, label, className) {
  const link = el("a", className, label);
  link.href = "#" + tab;
  return link;
}

function pickWho(who) {
  const age = who.ageMin != null && who.ageMax != null ? `만 ${who.ageMin}~${who.ageMax}세`
    : who.ageMin != null ? `만 ${who.ageMin}세 이상` : who.ageMax != null ? `만 ${who.ageMax}세 이하` : "";
  return [
    age, who.incomeNote || (who.lowIncomeOnly ? "기초생활수급자·차상위계층" : ""),
    who.workers?.join("·"), who.excludeWorkers?.length && who.excludeWorkers.join("·") + " 제외",
    who.sido?.join("·"), who.car && "자동차 보유", who.housing?.join("·"),
    who.needsChild && "자녀 있음", who.eligibilityNote
  ].filter(Boolean).join("\n") || "별도 대상 제한 없음";
}

function pickNote(item) {
  return item.status === "check" ? el("span", "row-meta", "조건 확인 필요") : null;
}

function openPick(item) {
  showDetail(item.title, false, [
    ["무엇", item.plain], ["얼마", detailCopy(item.amountText, item.basis)], ["누가", pickWho(item.who)],
    ["어떻게", item.how], ["언제", item.when]
  ], item.url, { note: pickNote(item) });
}

function pickRow(item) {
  return rowControl({ open: () => openPick(item) }, "row pick-row",
    el("span", "row-text", el("span", "pick-title", el("span", "row-title", item.title),
      el("span", "pick-kind", item.kind)), el("span", "row-sub", item.plain), pickNote(item)),
    el("span", "status pick-amount", item.amountText));
}

function renderPicks(today) {
  const items = visiblePicks(today);
  const groups = pickKinds.map(kind => {
    const group = items.filter(item => item.kind === kind);
    return group.length ? el("section", "card", el("h2", null, kind), listing(group.map(pickRow))) : null;
  });
  return [pageHead("챙길 수 있는 돈", null, button("내 조건 바꾸기", "quiet-button text-button", openProfile)),
    dataNotice(["picks"]), items.length ? el("div", "stack", ...groups)
      : el("p", "state", "조건에 맞는 추천이 없어요")];
}

function dormantCount() {
  return data.dormant.filter(item => Object.hasOwn(dormantChecks, item.id)).length;
}

function openDormant() {
  const progress = el("p", "row-meta");
  progress.setAttribute("aria-live", "polite");
  const updateProgress = () => {
    const count = dormantCount();
    const first = Object.values(dormantChecks).sort()[0];
    const again = first ? `${Number(first.slice(0, 4)) + 1}년 ${Number(first.slice(5, 7))}월` : "";
    progress.textContent = count === data.dormant.length && again
      ? `모두 확인했어요 · ${again}에 다시 알려 드릴게요`
      : `${data.dormant.length}곳 중 ${count}곳 확인함` + (dormantDue.size ? " · 다시 확인할 때가 됐어요" : "");
  };
  updateProgress();
  const rows = data.dormant.map(item => {
    const check = el("input");
    check.type = "checkbox";
    check.checked = Object.hasOwn(dormantChecks, item.id);
    check.setAttribute("aria-label", item.title + " 확인함");
    check.addEventListener("change", () => {
      const next = { ...dormantChecks };
      if (check.checked) next[item.id] = dayDate(seoulDay()).toISOString().slice(0, 10);
      else delete next[item.id];
      try {
        localStorage.setItem(DORMANT_KEY, JSON.stringify(next));
      } catch {
        check.checked = Object.hasOwn(dormantChecks, item.id);
        progress.textContent = "이 기기에 확인 기록을 저장할 수 없어요";
        return;
      }
      dormantChecks = next;
      updateProgress();
      const counter = document.querySelector("#dormant-count");
      if (counter) counter.textContent = `${dormantCount()}/5`;
    });
    const detail = button("", "row dormant-detail", () => showDetail(item.title, false, [
      ["무엇", item.what], ["어디서", item.where], ["어떻게", item.how]
    ], item.url, { linkLabel: "사이트 열기" }));
    detail.append(el("span", "row-text", el("span", "row-title", item.title),
      el("span", "row-meta", dormantDue.has(item.id) ? item.where + " · 1년이 지나 다시 확인해요" : item.where)));
    return el("div", "dormant-row", el("label", "check-target", check), detail);
  });
  showSheet("잠자는 내 돈 5곳", progress,
    rows.length ? listing(rows) : el("p", "state", "확인할 목록을 불러오지 못했어요"));
}

function yearendFits(who, today) {
  const worker = profile.worker;
  if (who === "worker") return worker == null || worker === "직장인" || worker === "공무원";
  if (who === "officer") return worker == null || worker === "공무원";
  if (who === "homeless") return profile.homeless == null || profile.homeless === true;
  if (who === "child") return hasChildGrade(today, 1, 6);
  return who === "all";
}

function saveYearendChecks(year, checked) {
  yearendChecks = { [year]: [...checked] };
  try { localStorage.setItem(YEAREND_KEY, JSON.stringify(yearendChecks)); } catch {}
}

function yearendChecklist(today) {
  const year = String(dateParts(today)[0]);
  const checked = new Set(Array.isArray(yearendChecks[year]) ? yearendChecks[year] : []);
  if (Object.keys(yearendChecks).some(key => key !== year)) saveYearendChecks(year, checked);

  const monthDay = dayDate(today).toISOString().slice(5, 10);
  const items = data.yearend.filter(item =>
    item.from <= monthDay && monthDay <= item.until && yearendFits(item.who, today));
  if (!items.length) return null;

  const heading = el("h2", "section-label");
  heading.setAttribute("aria-live", "polite");
  const list = listing([]);
  let expanded = false;
  const more = button("", "quiet-button text-button", () => {
    const firstNew = list.children.length;
    expanded = true;
    update();
    list.children[firstNew]?.querySelector("input").focus();
  });
  const moreControl = el("div", null, more);
  const rows = items.map(item => {
    const check = el("input");
    check.type = "checkbox";
    check.checked = checked.has(item.id);
    check.setAttribute("aria-label", item.title);
    const detail = el("div", "row-text yearend-detail",
      el("span", "row-title", item.title),
      el("span", "row-meta", item.note), officialLink(item.url, "바로가기", "quiet-button text-button"));
    const row = { check, node: el("li", null,
      el("div", "dormant-row yearend-row", el("label", "check-target", check), detail)) };
    check.addEventListener("change", () => {
      if (check.checked) checked.add(item.id);
      else checked.delete(item.id);
      saveYearendChecks(year, checked);
      if (rows.every(({ check }) => check.checked)) expanded = false;
      update(row);
    });
    return row;
  });

  function update(focused) {
    const pending = rows.filter(({ check }) => !check.checked);
    const done = rows.length - pending.length;
    const allDone = done === rows.length;
    const ordered = [...pending, ...rows.filter(({ check }) => check.checked)];
    const visible = expanded ? ordered : ordered.slice(0, allDone ? 0 : 3);
    heading.textContent = "12월에 끝나는 것 · " + (allDone ? "다 했어요" : `${done}/${rows.length} 했음`);
    list.replaceChildren(...visible.map(({ node }) => node));
    moreControl.hidden = visible.length === rows.length;
    more.textContent = allDone ? "다시 보기" : `나머지 ${rows.length - visible.length}개 보기`;
    if (focused) (visible.includes(focused) ? focused.check : visible.at(-1)?.check ?? more).focus();
  }

  update();
  return el("section", null, heading, list, moreControl);
}

let homeEventDay = null;
let homeShowAll = false;

function inDistrict(item, sigungu) {
  return item.sigungu === sigungu || (item.sigungu ?? "").startsWith(sigungu + " ");
}

// 구청 위치(위도, 경도). 행사 좌표 평균은 그날 자료에 따라 동작구·강남구처럼 빠지는 구가 생겨 고정표를 쓴다.
const seoulDistrictHalls = {
  "종로구": [37.5735, 126.9790], "중구": [37.5641, 126.9979], "용산구": [37.5324, 126.9906],
  "성동구": [37.5634, 127.0369], "광진구": [37.5385, 127.0823], "동대문구": [37.5744, 127.0400],
  "중랑구": [37.6066, 127.0927], "성북구": [37.5894, 127.0167], "강북구": [37.6397, 127.0256],
  "도봉구": [37.6688, 127.0471], "노원구": [37.6542, 127.0568], "은평구": [37.6027, 126.9291],
  "서대문구": [37.5791, 126.9368], "마포구": [37.5663, 126.9019], "양천구": [37.5170, 126.8664],
  "강서구": [37.5510, 126.8495], "구로구": [37.4955, 126.8875], "금천구": [37.4569, 126.8955],
  "영등포구": [37.5264, 126.8962], "동작구": [37.5124, 126.9393], "관악구": [37.4784, 126.9516],
  "서초구": [37.4837, 127.0324], "강남구": [37.5172, 127.0473], "송파구": [37.5145, 127.1059],
  "강동구": [37.5301, 127.1238]
};

function buildDistrictCentres() {
  return new Map(Object.entries(seoulDistrictHalls).map(([district, [lat, lng]]) => [district, { lat, lng }]));
}

function nearDistricts(sido, sigungu) {
  if (sido !== "서울특별시" || !sigungu || sigungu === "모름") return null;
  const centre = (districtCentres ??= buildDistrictCentres()).get(sigungu);
  if (!centre) return null;
  const distance = ({ lat, lng }) => (lat - centre.lat) ** 2 +
    ((lng - centre.lng) * Math.cos((lat + centre.lat) * Math.PI / 360)) ** 2;
  const neighbours = [...districtCentres].filter(([district]) => district !== sigungu && district.endsWith("구"))
    .sort(([, a], [, b]) => distance(a) - distance(b)).slice(0, 4);
  return [sigungu, ...neighbours.map(([district]) => district)];
}

function districtRank(item, near) {
  const index = near?.findIndex(district => inDistrict(item, district)) ?? -1;
  return index < 0 ? Infinity : index;
}

function districtOrder(first, second, sigungu, near) {
  if (near) return districtRank(first, near) - districtRank(second, near);
  if (!sigungu) return 0;
  return Number(inDistrict(second, sigungu)) - Number(inDistrict(first, sigungu));
}

function targetGrades(text) {
  const grades = text.match(/(?:초\s*등(?:\s*학\s*[교생])?|초)\s*([1-6])\s*(?:학\s*년\s*)?(?:[~-]\s*([1-6])|이\s*상)|(고\s*학\s*년)|(저\s*학\s*년)|(\(\s*전\s*학\s*년\s*\))/);
  if (grades?.[1]) return [Number(grades[1]), Number(grades[2] ?? 6)];
  if (grades?.[3]) return [4, 6];
  if (grades?.[4]) return [1, 3];
  if (grades?.[5]) return [1, 6];
  const group = text.match(/(초\s*등)|청\s*소\s*년|중\s*학|고\s*등/);
  return group && (group[1] ? [1, 6] : [7, 12]);
}

function targetAges(text) {
  const ages = text.match(/(\d+)\s*[~-]\s*(\d+)\s*세|(\d+)\s*세\s*(이\s*상|미\s*만|이\s*하)/);
  if (!ages) return null;
  if (ages[1]) return [Number(ages[1]), Number(ages[2])];
  const age = Number(ages[3]);
  const limit = ages[4].replace(/\s/g, "");
  if (limit === "이상") return [age, Infinity];
  return [0, limit === "미만" ? age - 1 : age];
}

function inAudienceRange(value, range) {
  return !range || (value >= range[0] && value <= range[1]);
}

function familyFit(item, person, today = seoulDay()) {
  let target = (item.target ?? "").trim();
  if (/^(?:제한\s*없음|누\s*구\s*나)/.test(target)) {
    target = target.replace(/\([^()]*\d[^()]*\)/g, "");
  }
  const prefix = item.title?.match(/^\s*(\([^()]*\))/)?.[1] ?? "";
  const text = (target + " " + prefix).trim();
  if (!text) return { fits: true, child: null };

  const adult = /성\s*인|누\s*구|제한\s*없음|일\s*반|전\s*체|시\s*민|구\s*민|어\s*른|직\s*장\s*인/.test(text);
  if (!adult && /외\s*국\s*인|다\s*문\s*화/.test(text)) return { fits: false, child: null };

  const grades = targetGrades(text);
  const gradeOffset = grades && /예비/.test(text) ? 1 : 0;
  const ages = targetAges(text);
  const birthMatch = text.match(/(\d{4})\s*년\s*생\s*[~-]\s*(\d{4})\s*년\s*생/);
  const births = birthMatch && [Number(birthMatch[1]), Number(birthMatch[2])].sort((a, b) => a - b);
  const preschool = /유\s*아|미\s*취\s*학|키\s*즈\s*카\s*페/.test(text);
  const children = /어\s*린\s*이|아\s*동/.test(text);
  const family = /가\s*족/.test(text);
  const youth = /청\s*년/.test(text);
  const childOnly = grades || births || preschool || children;
  let eligibleAges = ages;
  if (preschool) eligibleAges = [ages?.[0] ?? 0, Math.min(ages?.[1] ?? 7, 7)];
  else if (!ages && children && !/\d/.test(text)) eligibleAges = [0, 13];
  else if (youth) eligibleAges = [Math.max(ages?.[0] ?? 19, 19), Math.min(ages?.[1] ?? 39, 39)];

  const year = dateParts(today)[0];
  const birthYears = person.child === "없음" ? [] : person.childBirthYears ?? [];
  const parentAge = person.birthYear ? year - person.birthYear : undefined;
  if (parentAge === undefined && !birthYears.length && (person.child !== "없음" || !childOnly)) {
    return { fits: true, child: null };
  }

  const adultFits = adult && (parentAge === undefined || inAudienceRange(parentAge, ages));
  const parentFits = adultFits || (!childOnly && inAudienceRange(parentAge, eligibleAges));
  const mentionChildren = family || children || /초\s*등/.test(text);
  if (adultFits ? mentionChildren : childOnly || eligibleAges || family) {
    const school = schoolYear(today);
    for (const birthYear of birthYears) {
      const grade = childGrade(birthYear, school);
      if (grade !== null && grade + gradeOffset <= 12 && inAudienceRange(grade + gradeOffset, grades) &&
          inAudienceRange(year - birthYear, eligibleAges) && inAudienceRange(birthYear, births)) {
        const together = adultFits || /가\s*족|보\s*호\s*자|부\s*모|동\s*반/.test(text);
        return { fits: true, child: { label: gradeLabel(grade), together } };
      }
    }
  }
  return { fits: parentFits, child: null };
}

function childParticle(label) {
  // 일·삼·육·칠·팔(1·3·6·7·8)과 '미취학'은 받침이 있어 "과", 나머지는 "와"를 붙인다.
  return /[13678학]$/.test(label) ? "과" : "와";
}

function childFitText(child) {
  return child ? child.label + (child.together ? childParticle(child.label) + " 함께" : " 가능") : "";
}

function yearLongEvent(item) {
  return item.endDay - item.startDay > 14;
}

function weeklyEvents(today, now, sido, sigungu, near) {
  const last = today + 6;
  const events = upcomingEvents(today)
    .filter(item => item.free === true && (!sido || item.sido === sido) &&
      (!near || Number.isFinite(districtRank(item, near))) && (homeShowAll || familyFit(item, profile, today).fits) &&
      (item.applyDay >= today || (item.endDay >= today && item.startDay <= last) ||
        (item.applyOpening?.day <= today + 14 && applicationStartsLater(item.applyOpening, today, now))))
    .map(item => ({ ...item, day: Math.max(today, item.startDay) }))
    .sort((a, b) => a.day - b.day || districtOrder(a, b, sigungu, near) ||
      (a.applyDay >= today ? a.applyDay : Infinity) - (b.applyDay >= today ? b.applyDay : Infinity) ||
      b.startDay - a.startDay);
  if (!sigungu || sido === "서울특별시") return events;
  const local = events.filter(item => inDistrict(item, sigungu));
  if (!sido || local.length >= 5) return local;
  const nearby = events.filter(item => !inDistrict(item, sigungu) && item.sigungu).slice(0, 5 - local.length);
  const selected = new Set([...local, ...nearby]);
  return events.filter(item => selected.has(item));
}

// "성인(성인), 청소년(중,고등학생)…"처럼 긴 대상 설명을 한 줄로 줄인다. 괄호 설명은 빼되,
// "제한없음(경찰, 소방 가족)"처럼 괄호 안이 핵심이면 그 안을 쓴다.
function shortTarget(text = "") {
  let plain = text;
  while (/\([^()]*\)/.test(plain)) plain = plain.replace(/\([^()]*\)/g, "");
  plain = plain.replace(/\s+/g, " ").replace(/\s+,/g, ",").trim();
  let value = plain;
  if (/^제한\s*없음$/.test(plain)) value = (text.match(/^제한\s*없음\s*\((.*)\)$/)?.[1] ?? "").trim();
  return value.length > 16 ? value.slice(0, 15) + "…" : value;
}

function homeEventRow(item, sigungu, status) {
  const [, month, day] = dateParts(item.endDay);
  const multiDay = item.startDay !== item.endDay ? `~${month}.${day}까지` : "";
  const nearby = (sigungu || item.source === "seoul") && !inDistrict(item, sigungu) ? item.sigungu : "";
  const target = shortTarget(item.target ?? "");
  const meta = [item.time, item.venue || item.placeAddr, multiDay, nearby, target].filter(Boolean).join(" · ");
  const child = childFitText(familyFit(item, profile).child);
  const metaLine = meta || child ? el("span", "row-meta", meta, child &&
    el("span", "child-fit", (meta ? " · " : "") + child)) : null;
  const row = rowControl({ open: () => openEvent(item) }, "row home-event-row",
    el("span", "row-text", status, el("span", "row-title", item.title), metaLine, sampleLabel(item)));
  row.id = eventRowId(item);
  return row;
}

// 달력 목록 · 왼쪽에 날짜를 크게 한 번만 쓰고, 같은 날이 이어지면 비운다. day가 null이면 이미 하고 있는 것.
function dayCell(day, today) {
  if (day === null) return el("span", "day-cell", el("b", "day-word", "진행 중"));
  const [year, month, date] = dateParts(day);
  const weekday = dayDate(day).getUTCDay();
  const [thisYear, thisMonth] = dateParts(today);
  const other = year !== thisYear || month !== thisMonth;
  return el("span", "day-cell" + (weekday === 0 ? " sun" : weekday === 6 ? " sat" : ""), el("b", null, String(date)),
    other ? `${month}월 ${weekdays[weekday]}` : weekdays[weekday] + "요일");
}

function datedItems(entries, today, previous) {
  return entries.map(({ day, control }) => {
    const same = day === previous;
    previous = day;
    return el("li", same ? "same-day" : null, same ? null : dayCell(day, today), control);
  });
}

function datedListing(entries, today) {
  return el("ul", "dated", ...datedItems(entries, today));
}

// 오늘 마감인데 마감 시각이 이미 지났으면 신청할 수 없다.
function applyOpen(item, today, now = Date.now()) {
  if (!(item.applyDay >= today)) return false;
  if (item.applyDay > today || !/^\d\d:\d\d$/.test(item.applyEndTime ?? "")) return true;
  return koreanTime.format(now).padStart(5, "0") < item.applyEndTime;
}

function homeOpeningStatus(start, today) {
  const { day, time } = start;
  const soon = day <= today + 1;
  const date = day === today ? "오늘" : day === today + 1 ? "내일"
    : dateLabel(day) + "(" + weekdays[dayDate(day).getUTCDay()] + ")";
  return el("span", soon ? "status countdown" : "status",
    date + (time === null ? "" : " " + koreanTime.format(time)) + " 신청 열림");
}

function homeRecentStatus(item, today) {
  if (item.applyDay === today) return statusText("오늘 마감");
  const days = today - item.applyOpening.day;
  return statusText(days === 0 ? "오늘 열림" : days === 1 ? "어제 열림" : `${days}일 전 열림`);
}

function homeDayStatus(item, today, now) {
  if (item.applyDay === today) return statusText("오늘 마감");
  if (applicationStartsLater(item.applyOpening, today, now)) return homeOpeningStatus(item.applyOpening, today);
  if (applyOpen(item, today, now)) return statusText("신청 받는 중");
  return item.entry ? statusText(item.entry) : null;
}

function showVacation(today) {
  const monthDay = dayDate(today).toISOString().slice(5, 10);
  return (monthDay >= "11-15" || monthDay <= "02-15") && hasChildGrade(today, 1, 9);
}

function vacationMatches(item, today) {
  const keywords = /방학|캠프|겨울\s*학교/;
  if (keywords.test(item.title ?? "") || keywords.test(item.target ?? "")) return true;
  const [year, month] = dateParts(today);
  const startYear = month <= 2 ? year - 1 : year;
  const endYear = startYear + 1;
  return item.startDay >= dayNumber(startYear + "-12-22") && item.startDay <= dayNumber(endYear + "-02-28");
}

function homeVacation(today, now, sigungu, shown) {
  if (!showVacation(today)) return null;
  const events = upcomingEvents(today).flatMap(item => {
    if (item.sido !== "서울특별시" || shown.has(item.id) || !vacationMatches(item, today)) return [];
    const opensLater = Boolean(applicationStartsLater(item.applyOpening, today, now));
    const noApplicationDates = !item.applyStart && !item.applyEnd && !item.applyOpen && !item.apply_open;
    if (!opensLater && !applyOpen(item, today, now) && !(noApplicationDates && item.endDay >= today)) return [];
    const child = familyFit(item, profile, today).child;
    return child ? [{ item, child, opensLater }] : [];
  }).sort((a, b) => Number(b.opensLater) - Number(a.opensLater) ||
    (a.opensLater ? compareApplicationStarts(a.item, b.item) : a.item.startDay - b.item.startDay));
  if (!events.length) return null;

  const { label } = events[0].child;
  const rows = events.slice(0, 3).map(({ item, opensLater }) => {
    shown.add(item.id);
    return { day: item.startDay < today ? null : item.startDay, control: homeEventRow(item, sigungu,
      opensLater ? homeOpeningStatus(item.applyOpening, today) : homeDayStatus(item, today, now)) };
  });
  const more = events.length > rows.length ? tabLink("events", `방학 프로그램 ${events.length}건 모두 보기`,
    "quiet-button text-button") : null;
  more?.addEventListener("click", () => {
    eventFilter = "vacation";
    eventCategory = "전체";
    eventQuery = "";
    eventRegion = ["", ""];
    eventFamilyFilter = true;
  });
  return el("section", null, el("h2", "section-label", `겨울방학 · ${label}${childParticle(label)} 갈 곳`), datedListing(rows, today), more);
}

function takeHomeEvents(items, limit) {
  // 한 장소가 목록을 채우지 않도록 섹션마다 장소당 2건까지만 보인다.
  const perVenue = new Map();
  const shown = [];
  for (const item of items) {
    const key = item.venue || item.title;
    const count = perVenue.get(key) ?? 0;
    if (count >= 2) continue;
    perVenue.set(key, count + 1);
    shown.push(item);
    if (shown.length === limit) break;
  }
  return shown;
}

function homeLocation(sido, near) {
  if (!hasProfile()) {
    return el("div", "home-location", el("p", null, "내 동네를 넣으면 가까운 행사만 보여요"),
      button("동네 설정", "quiet-button text-button", openProfile));
  }
  const label = homeShowAll ? (sido ? shortEventRegion(sido) + " 전체" : "전국") + " · 모든 대상"
    : (near ? near.join("·") + " · " : "") + "나에게 맞는 것만";
  const control = button(homeShowAll ? "나에게 맞는 것만" : "모두 보기", "quiet-button text-button", () => {
    homeShowAll = !homeShowAll;
    render({ focusFilter: control.dataset.filter });
  });
  control.dataset.filter = "home-fit";
  return el("div", "home-location", el("p", null, label), control);
}

function homeEvents(today, now, sido, sigungu) {
  const near = nearDistricts(sido, sigungu);
  const activeNear = homeShowAll ? null : near;
  const compareDistrict = (a, b) => districtOrder(a, b, sigungu, activeNear);
  const all = weeklyEvents(today, now, sido, sigungu, activeNear);
  // 서울 예약은 신청만 이번 주이고 행사는 몇 주 뒤인 경우가 많아 날짜 목록에는 7일 안 행사만 둔다.
  const events = all.filter(item => item.day <= today + 6 && (homeShowAll || !yearLongEvent(item)));
  const opening = all.filter(item => item.applyOpening?.day <= today + 14 &&
    applicationStartsLater(item.applyOpening, today, now));
  const onDay = day => new Set([...events.filter(item => item.day === day),
    ...opening.filter(item => item.applyOpening.day === day)].map(item => item.id)).size;
  const week = el("div", "week");
  week.setAttribute("role", "group");
  week.setAttribute("aria-label", "날짜 고르기");
  if (homeEventDay !== null && (homeEventDay < today || homeEventDay > today + 6)) homeEventDay = null;
  for (let day = today; day <= today + 6; day++) {
    const count = onDay(day);
    const weekday = dayDate(day).getUTCDay();
    const cell = button("", weekday === 0 ? "sun" : weekday === 6 ? "sat" : "", () => {
      homeEventDay = homeEventDay === day ? null : day;
      render({ focusFilter: cell.dataset.filter });
    });
    cell.append(day === today ? "오늘" : weekdays[weekday], el("b", null, String(dateParts(day)[2])),
      el("small", null, count ? count + "건" : ""));
    cell.dataset.filter = day;
    cell.disabled = !count && homeEventDay !== day;
    cell.setAttribute("aria-pressed", String(homeEventDay === day));
    if (day === today && homeEventDay === null) cell.setAttribute("aria-current", "date");
    week.append(cell);
  }
  const showAllDays = homeEventDay === null ? null : el("div", "home-location day-only",
    el("p", null, dateLabel(homeEventDay) + " " + weekdays[dayDate(homeEventDay).getUTCDay()] + "요일만 보는 중"),
    button("전체 보기", "quiet-button text-button", () => { homeEventDay = null; render({ focusMain: true }); }));
  const sections = [];
  const applications = homeEventDay === null ? all : [];
  const soon = takeHomeEvents(opening.filter(item => homeEventDay === null || item.applyOpening.day === homeEventDay)
    .sort((a, b) => compareApplicationStarts(a, b) || compareDistrict(a, b)), homeEventDay === null ? 5 : 20);
  if (soon.length) {
    sections.push(el("section", null, el("h2", "section-label", "곧 신청 열림"), datedListing(soon.map(item => {
      const { day, time } = item.applyOpening;
      return { day, control: homeEventRow(item, sigungu,
        el("span", "status countdown", time === null ? "신청 열림" : koreanTime.format(time) + " 신청 열림")) };
    }), today)));
  }
  const recent = applications.filter(item => item.applyOpening?.day >= today - 7 &&
    !applicationStartsLater(item.applyOpening, today, now) && applyOpen(item, today, now))
    .sort((a, b) => compareApplicationStarts(b, a) || compareDistrict(a, b));
  const opened = takeHomeEvents(recent, 5);
  if (opened.length) {
    const rest = recent.length - opened.length;
    const applyMore = rest > 0 ? tabLink("events", `신청 받는 행사 ${rest}건 더 보기`, "quiet-button text-button") : null;
    applyMore?.addEventListener("click", () => {
      eventFilter = "apply";
      eventCategory = "전체";
      eventQuery = "";
      if (near) eventRegion = nearbyEventRegion;
    });
    const heading = el("div", "home-section-heading", el("h2", "section-label", "방금 열림 · 자리 있음"),
      seatStatusTime ? el("span", "row-meta", "자리 현황 " + seatStatusTime + " 기준") : null);
    sections.push(el("section", null, heading,
      datedListing(opened.map(item => ({ day: item.applyOpening.day,
        control: homeEventRow(item, sigungu, homeRecentStatus(item, today)) })), today), applyMore));
  }
  const shown = new Set([...soon, ...opened].map(item => item.id));
  const vacation = homeEventDay === null ? homeVacation(today, now, sigungu, shown) : null;
  if (vacation) sections.push(vacation);
  const selected = events.filter(item => !shown.has(item.id) && (homeEventDay === null || item.day === homeEventDay));
  const week7 = takeHomeEvents(selected, 12).map(item => ({ day: item.day,
    control: homeEventRow(item, sigungu, homeDayStatus(item, today, now)) }));
  if (week7.length) sections.push(el("section", null, el("h2", "section-label", "7일 안에 가는 무료 행사"),
    datedListing(week7, today)));
  const more = tabLink("events", "공연 탭에서 더 보기", "quiet-button text-button card-link");
  more.addEventListener("click", () => {
    eventFilter = "free";
    eventCategory = "전체";
    eventQuery = "";
  });
  return [week, showAllDays ?? homeLocation(sido, near), dataNotice(eventDataKeys),
    sections.length ? el("div", "home-event-groups", ...sections)
      : el("p", "state", "7일 안에 맞는 무료 행사가 없어요"), more];
}

function tipCard(today) {
  const [year] = dateParts(today);
  const dayOfYear = today - dayNumber(year + "-01-01");
  const tip = data.tips[dayOfYear % data.tips.length];
  return el("section", "card", el("h2", null, "오늘의 생활정보"), tip
    ? el("div", "tip-content", el("span", "row-meta", tip.category),
      el("h3", null, tip.title), el("p", null, tip.body),
      officialLink(tip.link, "공식 안내 보기", "quiet-button text-button"))
    : el("p", "state", "오늘 표시할 생활정보가 없어요."));
}

function renderToday(today, now) {
  const sido = profile.sido === "모름" ? "" : profile.sido;
  const sigungu = profile.sigungu === "모름" ? "" : profile.sigungu;
  const tax = upcomingTaxes(today, true)[0];
  const due = matchingBenefits(today).filter(item => item.endDay - today <= 14 && readyToReceive(item, today)).length;
  const dueLink = tabLink("benefits", null, "row quiet-row");
  dueLink.append(el("span", "row-title", "지원금 마감 임박"), el("span", "status", `${due}건`));
  dueLink.addEventListener("click", () => {
    benefitSortByDeadline = true;
    benefitQuery = "";
    benefitLimit = BENEFIT_PAGE_SIZE;
  });
  const counter = el("span", "status", `${dormantCount()}/5`);
  counter.id = "dormant-count";
  const dormant = button("", "row quiet-row", openDormant);
  dormant.id = "dormant-button";
  dormant.append(el("span", "row-title", "잠자는 내 돈 5곳"), counter);
  const picks = tabLink("picks", `이득 보는 제도 ${visiblePicks(today).length}가지`, "row quiet-row row-title");
  const taxRow = tax ? rowControl({ open: () => openTax(tax) }, "row quiet-row",
    el("span", "row-text", el("span", "row-title", "다가오는 세금"), el("span", "row-meta", tax.title)),
    statusText(taxStatus(tax, today))) : null;
  const saved = upcomingEvents(today).filter(item => savedEvents.has(item.id));
  const deadline = saved.filter(item => applyOpen(item, today)).sort((a, b) => a.applyDay - b.applyDay)[0];
  const first = saved[0];
  const savedRow = first ? tabLink("events", null, "row quiet-row") : null;
  if (savedRow) {
    savedRow.append(el("span", "row-text", el("span", "row-title", "관심 행사"),
      el("span", "row-meta", deadline ? deadline.title + " 신청 마감" : first.title + " " + dateLabel(first.startDay))),
      deadline ? statusText(dDay(deadline.applyDay - today)) : statusText(`${saved.length}건`));
    savedRow.addEventListener("click", () => {
      eventFilter = "saved"; eventCategory = "전체"; eventRegion = ["", ""]; eventQuery = "";
    });
  }
  return [el("h1", "sr-only", koreanDate.format(dayDate(today)) + " 무료 행사"),
    ...homeEvents(today, now, sido, sigungu), el("div", "stack home-extras",
      yearendChecklist(today),
      el("section", null, el("h2", "section-label", "그 밖에 챙길 것"),
        listing([savedRow, dueLink, dormant, picks, taxRow].filter(Boolean)),
        dataNotice(dataKeys.filter(key => !eventDataKeys.includes(key)))), tipCard(today))];
}

// 지원금 · 이전 수집본에도 금액과 조건을 표시한다.
const legacyPersonal = ["근로자/직장인", "구직자/실업자", "대학생", "임산부", "출산/입양", "장애인", "국가보훈대상자"];
const legacyHousehold = ["1인가구", "무주택세대", "다자녀가구", "한부모가정"];
const narrowTraits = new Set([
  "예비부모/난임", "임산부", "출산/입양", "장애인", "국가보훈대상자", "질병/질환자",
  "한부모가정", "다자녀가구", "농업인", "어업인", "축산업인", "임업인",
  "초등학생", "중학생", "고등학생", "대학생", "다문화가족", "북한이탈주민", "신규전입", "확대가족"
]);
const BENEFIT_PAGE_SIZE = 40;
let benefitLimit = BENEFIT_PAGE_SIZE;
let benefitQuery = "";
let benefitSortByDeadline = false;
const legacyWonUnits = { 억: 100_000_000, 천만: 10_000_000, 백만: 1_000_000, 십만: 100_000, 만: 10_000,
  천: 1_000, 백: 100, 십: 10, "": 1 };
const wonNumber = "(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?";
const wonUnit = "억|천\\s*만|백\\s*만|십\\s*만|만|천|백|십";
const wonPart = new RegExp(`(${wonNumber})\\s*(${wonUnit})?`, "g");
const wonFigure = new RegExp(`(?<!\\d)(?<!\\d[.,])((?:(?:매월|월|연간|연|1인당|최대)\\s*)*)` +
  `(?:${wonNumber}\\s*(?:${wonUnit})?\\s*원?\\s*[~～∼–-]\\s*)?` +
  `((?:${wonNumber}\\s*(?:${wonUnit})\\s*)*${wonNumber}\\s*(?:${wonUnit})?\\s*)원(\\s*상당)?`, "g");

function shortBenefitText(value = "") {
  const text = value.replace(/^[ \t○□]*-(?!\d)|[○□]/gm, " ").trim().replace(/\s+/g, " ");
  return text.length <= 60 ? text : text.slice(0, Math.max(0, text.lastIndexOf(" ", 60))).trimEnd();
}

function legacyBenefitAmount(item) {
  const support = item.amount ?? "";
  if (/융자|대출|보증(?!금)|\bloan\b/i.test(item.name + " " + support)) return { amountWon: null, amountText: "" };
  for (const source of [support, item.name]) {
    let best = { amountWon: null, amountText: "" };
    for (const clause of source.split(/[\r\n;○□]/)) {
      const matches = [...clause.matchAll(wonFigure)];
      matches.forEach((match, index) => {
        const [, prefix, figure, equivalent] = match;
        let won = [...figure.matchAll(wonPart)].reduce((total, [, value, unit = ""]) =>
          total + Number(value.replaceAll(",", "")) * legacyWonUnits[unit.replace(/\s/g, "")], 0);
        const amount = figure.trim().replace(/\s+/g, " ") + " 원";
        let label = [prefix.trim(), amount, equivalent?.trim()].filter(Boolean).join(" ");
        if (prefix.includes("월")) {
          const trailing = clause.slice(match.index + match[0].length, matches[index + 1]?.index);
          const leading = index === 0 ? clause.slice(0, match.index) : "";
          const months = (trailing.match(/(\d+)\s*개월(?!\s*(?:미만|이상|이하|초과))/) ??
            leading.match(/(\d+)\s*개월\s*(?:간|동안)?\s*$/))?.[1];
          won *= months == null ? 12 : Number(months);
          if (months) label += ` · 최대 ${months}개월`;
        }
        won = Math.trunc(won);
        if (Number.isSafeInteger(won) && won > (best.amountWon ?? 0)) {
          best = { amountWon: won, amountText: label.length <= 30 ? label : "" };
        }
      });
    }
    if (best.amountWon != null) return best;
  }
  return { amountWon: null, amountText: "" };
}

function prepareBenefit(item) {
  const cond = item.cond ?? {};
  const flags = cond.flags ?? [];
  const need = cond.need ?? [
    ...[legacyPersonal, legacyHousehold].flatMap(group => group.every(trait => flags.includes(trait))
      ? [] : group.filter(trait => flags.includes(trait))),
    ...(cond.homeless === true ? ["무주택세대"] : []),
    ...(cond.household?.length === 1 && cond.household[0] === "1인" ? ["1인가구"] : [])
  ];
  return {
    ...item, cond: { ...cond, need },
    ...(Object.hasOwn(item, "amountWon") ? {} : legacyBenefitAmount(item)),
    plain: item.plain ?? shortBenefitText(item.summary),
    who: item.who ?? shortBenefitText(item.target?.split(/[\r\n;]|,(?=\s)|\.(?=\s|$)/).find(line => line.trim())),
    deadlineText: item.deadlineText ?? (item.deadline ? dateLabel(dayNumber(item.deadline)) : "")
  };
}

function confirmedTraits() {
  return new Set([
    ...(profile.homeless === true ? ["무주택세대"] : []),
    ...(profile.household === "1인" ? ["1인가구"] : []),
    ...(["직장인", "공무원"].includes(profile.worker) ? ["근로자/직장인"] : [])
  ]);
}

function benefitMatches(item, today) {
  if (item.sigungu && profile.sigungu && profile.sigungu !== "모름" && item.sigungu !== profile.sigungu) return false;
  const cond = item.cond;
  const income = cond.income ?? [];
  const need = cond.need;
  if (profile.lowIncome === false && income.includes("JA0201") &&
      income.every(code => code === "JA0201" || code === "JA0202")) return false;
  if (need.includes("무주택세대") && profile.homeless === false) return false;
  if (need.includes("1인가구") && profile.household && !["1인", "모름"].includes(profile.household)) return false;
  if (need.includes("구직자/실업자") && ["직장인", "공무원"].includes(profile.worker)) return false;
  if (need.includes("근로자/직장인") && profile.worker === "없음") return false;
  if (!Number.isInteger(profile.birthYear) || profile.birthYear <= 0) return true;
  const age = dateParts(today)[0] - profile.birthYear;
  return (cond.ageMin == null || age >= cond.ageMin) && (cond.ageMax == null || age <= cond.ageMax);
}

function conditionLabel(item) {
  return item.unconfirmed ? el("span", "row-meta", "조건 확인 필요") : null;
}

function relevance(item, today) {
  let score = item.confirmedCount * 2;
  if (item.sigungu && item.sigungu === profile.sigungu) score += 3;
  if (item.sido && item.sido === profile.sido) score += 2;
  if (item.endDay - today <= 30) score += 2;
  if (item.amountWon >= 1_000_000) score += 2;
  if (item.amountWon > 0) score += 1;
  if (item.narrow) score -= 4;
  if (item.field === "농림축산어업") score -= 3;
  return score;
}

function matchingBenefits(today) {
  const confirmed = confirmedTraits();
  return data.benefits.map(item => ({
    ...item, endDay: item.deadline ? dayNumber(item.deadline) : Infinity
  })).filter(item => item.endDay >= today && benefitMatches(item, today))
    .map(item => {
      const need = item.cond.need;
      const confirmedCount = need.filter(trait => confirmed.has(trait)).length;
      const narrow = need.length > 0 && need.every(trait => narrowTraits.has(trait));
      const match = { ...item, confirmedCount, narrow, unconfirmed: confirmedCount < need.length };
      return { ...match, score: relevance(match, today) };
    }).sort((first, second) => second.score - first.score || first.endDay - second.endDay ||
      first.name.localeCompare(second.name, "ko"));
}

function readyToReceive(item, today) {
  const cond = item.cond;
  const [year, month, day] = dateParts(today);
  const age = year - profile.birthYear;
  const youngest = age - Number(month !== 12 || day !== 31);
  const hasAgeLimits = cond.ageMin != null || cond.ageMax != null;
  const ageConfirmed = Number.isInteger(profile.birthYear) && profile.birthYear > 0 && age >= 0 &&
    youngest >= (cond.ageMin ?? 0) && age <= (cond.ageMax ?? Infinity);
  return !item.sample && !item.unconfirmed &&
    (!item.sigungu || item.sigungu === profile.sigungu) &&
    (!hasAgeLimits || ageConfirmed) && !cond.income?.length && !cond.incomeMax;
}

function openBenefit(item) {
  showDetail(item.name, item.sample, [
    ["무엇", item.plain || item.summary], ["누가", detailCopy(item.who, item.target)],
    ["얼마", detailCopy(item.amountText, item.amount)], ["어떻게 신청", item.how],
    ["마감", item.deadlineText || "상시"]
  ], item.url, { linkLabel: "정부24에서 자세히 보기", note: conditionLabel(item) });
}

function detailCopy(short, original) {
  if (!short || !original || short === original) return short || original;
  return el("div", "detail-copy", el("p", null, short), el("p", null, original));
}

// "1,800,000 원" → "180만 원", "지원자격" 같은 제목뿐인 설명은 건너뛴다.
function niceAmount(text) {
  const plainWon = /^([\d,]+)\s*원$/.exec(text || "");
  if (!plainWon) return text || "";
  const won = Number(plainWon[1].replaceAll(",", ""));
  return won >= 10000 ? `${(won / 10000).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}만 원` : text;
}
function usefulWho(item) {
  const who = (item.who || "").replace(/^[ㅇo○□\-·\s]+/, "");
  return who.length >= 8 && !/^(지원\s*자격|지원\s*대상|대상|자격|사업\s*대상)\s*:?$/.test(who) ? who : "";
}

function benefitRow(item, today) {
  const status = statusText(item.deadline ? dDay(item.endDay - today) : "상시");
  const preview = niceAmount(item.amountText) || usefulWho(item) || item.plain;
  return rowControl({ open: () => openBenefit(item) }, "row benefit-row",
    el("span", "row-text", el("span", "row-title", item.name), preview && el("span", "row-sub", preview),
      item.org ? el("span", "row-meta", item.org) : null, conditionLabel(item), sampleLabel(item)), status);
}

function benefitResults(items, today) {
  const terms = benefitQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length) {
    items = items.filter(item => {
      const searchable = [item.name, item.plain, item.org].join(" ").toLowerCase();
      return terms.every(term => searchable.includes(term));
    });
  }
  const row = item => benefitRow(item, today);
  const list = listing(items.slice(0, benefitLimit).map(row));
  const more = button("더 보기", "quiet-button text-button card-link", () => {
    const next = items.slice(benefitLimit, benefitLimit + BENEFIT_PAGE_SIZE).map(row);
    list.append(...next.map(control => el("li", null, control)));
    benefitLimit += BENEFIT_PAGE_SIZE;
    next[0]?.focus();
    if (benefitLimit >= items.length) more.parentElement.remove();
  });
  return items.length ? el("div", "card list-card", list,
    items.length > benefitLimit ? el("div", "list-more", more) : null)
    : el("p", "state", terms.length ? "검색 결과가 없어요" : "조건에 맞는 지원금이 없어요");
}

function renderBenefits(today) {
  const items = matchingBenefits(today);
  if (benefitSortByDeadline) items.sort((first, second) => first.endDay - second.endDay);
  const edit = button("내 조건 바꾸기", "quiet-button text-button", openProfile);
  edit.id = "benefit-profile-button";
  const results = el("div", null, benefitResults(items, today));
  const search = inputField("지원금 검색", "benefit-search", benefitQuery, {
    id: "benefit-search", type: "search", placeholder: "지원금 이름, 내용, 기관"
  });
  search.addEventListener("input", event => {
    benefitQuery = event.target.value;
    benefitLimit = BENEFIT_PAGE_SIZE;
    results.replaceChildren(benefitResults(items, today));
  });
  return [pageHead("지원금", hasProfile() ? null : el("p", null, "내 조건을 설정하면 맞는 지원금을 볼 수 있어요."), edit),
    search, dataNotice(["benefits"]), results];
}

// 세금 · 전년도에서 이어지는 기간과 다음 해 시작일을 함께 계산한다.
const taxWho = { all: "누구나", worker: "직장인", car: "자동차 보유자", owner: "주택 보유자", business: "사업자" };
let taxMonth = null;

function taxMatches(item) {
  if (item.who === "car") return profile.car !== false;
  if (item.who === "owner") return profile.homeless !== true;
  const worker = profile.worker;
  if (!["직장인", "공무원", "자영업", "프리랜서", "없음"].includes(worker)) return true;
  if (item.who === "worker") return worker === "직장인" || worker === "공무원";  // 공무원도 연말정산 대상
  if (item.who === "business") return worker === "자영업" || worker === "프리랜서";
  return true;
}

function taxOccurrence(item, year) {
  return {
    ...item,
    startDay: dayNumber(year + "-" + item.start),
    endDay: dayNumber((year + Number(Boolean(item.endNextYear))) + "-" + item.end)
  };
}

function upcomingTaxes(today, includeNextYear = false) {
  const [year] = dateParts(today);
  return data.taxes.filter(taxMatches).flatMap(item => {
    const years = [year];
    if (item.endNextYear) years.unshift(year - 1);
    if (includeNextYear) years.push(year + 1);
    return years.map(startYear => taxOccurrence(item, startYear));
  }).filter(item => item.endDay >= today)
    .sort((first, second) => Math.max(first.startDay, today) - Math.max(second.startDay, today) ||
      first.endDay - second.endDay);
}

function taxStatus(item, today) {
  if (item.startDay > today) return dDay(item.startDay - today);
  return item.endDay === today ? "오늘 마감" : "진행 중";
}

function openTax(item) {
  showDetail(item.title, false, [
    ["기간", periodLabel(item.startDay, item.endDay)], ["대상", taxWho[item.who]],
    ["신고·납부 내용", item.what], ["신고·납부 방법", item.how], ["챙길 점", item.tip]
  ], item.link);
}

function monthStrip(year, current) {
  const months = el("div", "months");
  months.setAttribute("role", "group");
  months.setAttribute("aria-label", year + "년 월별 세금 일정");
  for (let month = 1; month <= 12; month++) {
    const chip = button(month + "월", "chip", () => {
      taxMonth = taxMonth === month ? null : month;
      render({ retainControls: true, focusMonth: month });
    });
    chip.dataset.month = month;
    chip.setAttribute("aria-pressed", String(taxMonth === month));
    if (current === month) chip.setAttribute("aria-current", "date");
    months.append(chip);
  }
  return months;
}

function renderTaxes(today) {
  const [year, currentMonth] = dateParts(today);
  let items = upcomingTaxes(today);
  if (taxMonth) {
    const monthStart = Date.UTC(year, taxMonth - 1, 1) / DAY_MS;
    const nextMonth = Date.UTC(year, taxMonth, 1) / DAY_MS;
    items = items.filter(item => item.startDay < nextMonth && item.endDay >= monthStart);
  }
  const rows = items.map(item => ({ day: item.startDay > today ? item.startDay : item.endDay,
    control: rowControl({ open: () => openTax(item) }, "row",
      el("span", "row-text", statusText(taxStatus(item, today)), el("span", "row-title", item.title),
        el("span", "row-sub", periodLabel(item.startDay, item.endDay) + " · " + taxWho[item.who]),
        el("span", "row-note", item.tip))) }));
  return [pageHead("세금", el("p", null, year + "년 세금 달력")), monthStrip(year, currentMonth),
    el("p", "month-caption", taxMonth ? taxMonth + "월 일정" : "다가오는 일정"),
    dataNotice(["taxes"]), rows.length ? datedListing(rows, today) : el("p", "state", "다가오는 세금 일정이 없어요")];
}

// 공연 · 공연 기간과 티켓·신청 시작은 각각 표시한다.
const eventFilters = { all: "전체", free: "무료", apply: "신청 가능", tickets: "티켓 오픈", vacation: "방학" };
const eventRealms = {
  "뮤지컬": ["뮤지컬/오페라"],
  "콘서트": ["음악/콘서트", "국악"],
  "연극": ["연극", "무용/발레"],
  "전시": ["전시", "전시/관람", "미술제작", "역사"],
  "체험·교육": ["교육/체험", "교육체험", "공예/취미", "교양/어학", "도시농업", "자연/과학", "스포츠"],
  "숲·공원": ["공원탐방", "산림여가"],
  "축제": ["행사/축제", "문화행사"],
  "아이랑": ["아동/가족", "서울형키즈카페"],
  "청년": ["청년정보"]
};
let eventFilter = "all";
let eventFamilyFilter;
let eventCategory = "전체";
// 분야를 고르면 아래에 한 줄 더 나오는 세부 탭. 자료에 세부 분류가 없어 제목·장소의 낱말로 나눈다.
const classicWords = /클래식|교향|오케스트라|필하모닉|심포니|리사이틀|독주|독창회|실내악|협주|소나타|콰르텟|앙상블|합창|아리아|바흐|모차르트|베토벤|쇼팽/;
const koreanWords = /국악|판소리|민요|가야금|거문고|해금|대금|명창|풍류|마당놀이/;
const collegeWords = /대학로|동숭/;
const kidWords = /어린이|키즈|아동|유아|가족/;
const inCollege = item => collegeWords.test([item.title, item.venue, item.placeAddr].join(" "));
const forKids = item => item.realm === "아동/가족" || kidWords.test([item.title, item.target].join(" "));
const isKorean = item => item.realm === "국악" || koreanWords.test(item.title);
const isClassic = item => !isKorean(item) && classicWords.test([item.title, item.venue].join(" "));
const eventSubs = {
  "뮤지컬": { "대학로": inCollege, "어린이·가족": forKids, "내한·오리지널": item => /내한|오리지널/.test(item.title), "오페라": item => /오페라(?!\s*(극장|하우스))/.test(item.title) },
  "콘서트": { "대중음악": item => !isKorean(item) && !isClassic(item), "클래식": isClassic, "국악": isKorean },
  "연극": { "연극": item => item.realm !== "무용/발레", "대학로": inCollege, "무용·발레": item => item.realm === "무용/발레", "어린이·가족": forKids }
};
let eventSub = "전체";
let eventShelf = null;  // null이면 포스터 첫 화면, 아니면 "soon"·"ends"·"free"(포스터 모음)·"all"(날짜순)
const nearbyEventRegion = ["서울특별시", "", true];
let eventRegion;
let eventQuery = "";
const savedEvents = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem("chaenggim.saved"));
    return new Set(Array.isArray(saved) ? saved : []);
  } catch { return new Set(); }
})();
let savedEventsChanged = false;

function eventCategories(item) {
  const target = item.target ?? "";
  const categories = Object.entries(eventRealms).filter(([category, realms]) =>
    realms.includes(item.realm) || (category === "아이랑" && /어린이|유아|아동|초등|가족/.test(target)) ||
    (category === "청년" && /청년/.test(target))
  ).map(([category]) => category);
  return categories.length ? categories : ["기타"];
}

function eventOpenings(item, today = seoulDay(), now = Date.now()) {
  const start = item.applyOpening ?? applicationStart(item);
  return [
    { label: "티켓 오픈", opening: openingDate(item.ticketOpen ?? item.ticket_open) },
    { label: "신청 시작", opening: start
      ? (applicationStartsLater(start, today, now) ? start : null)
      : openingDate(item.applyOpen ?? item.apply_open) }
  ].filter(entry => entry.opening).map(({ label, opening }) => ({ label, ...opening }));
}

function upcomingEvents(today) {
  return eventDataKeys.flatMap(key => data[key]).map(item => ({
    ...item, url: item.url?.replaceAll("&amp;", "&"), startDay: dayNumber(item.start), endDay: dayNumber(item.end),
    applyDay: dayNumber(item.applyEnd), applyOpening: applicationStart(item)
  })).filter(item => item.endDay >= today || item.applyDay >= today)
    .sort((first, second) => first.startDay - second.startDay);
}

function eventMatches(item, today, now) {
  if (eventFilter === "saved") return savedEvents.has(item.id);
  if (eventFilter === "free") return item.free === true;
  if (eventFilter === "vacation") return vacationMatches(item, today);
  if (eventFilter === "apply") return !applicationStartsLater(item.applyOpening, today, now) && applyOpen(item, today, now);
  if (eventFilter === "tickets") {
    return eventOpenings(item, today, now).some(opening => opening.label === "티켓 오픈" && opensLater(opening, today, now));
  }
  return true;
}

function shortEventRegion(sido) {
  const shortNames = {
    충청북도: "충북", 충청남도: "충남", 경상북도: "경북", 경상남도: "경남", 전라북도: "전북", 전라남도: "전남"
  };
  return shortNames[sido] ?? sido.replace(/(?:통합특별시|특별자치[시도]|특별시|광역시|도)$/, "");
}

function eventRegionSelect(events, region, near) {
  const [sido, sigungu] = region;
  const provinces = new Set(events.map(item => item.sido).filter(Boolean));
  const districts = new Set(events.filter(item => item.sido === sido).map(item => item.sigungu).filter(Boolean));
  // 일정이 사라져도 현재 선택한 지역은 표시한다.
  if (sido) provinces.add(sido);
  if (sigungu) districts.add(sigungu);

  const select = el("select", "chip event-region");
  select.setAttribute("aria-label", "지역");
  select.dataset.filter = "event-region";
  const addOption = (value, label) => {
    const option = el("option", null, label);
    option.value = JSON.stringify(value);
    select.append(option);
  };
  const compare = (first, second) => first.localeCompare(second, "ko");
  addOption(["", ""], "전국");
  if (near) addOption(nearbyEventRegion, near[0] + "·가까운 구");
  for (const province of [...provinces].sort(compare)) {
    addOption([province, ""], shortEventRegion(province) + " 전체");
    if (province === sido) {
      for (const district of [...districts].sort(compare)) addOption([province, district], district);
    }
  }
  select.value = JSON.stringify(region);
  select.addEventListener("change", () => {
    eventRegion = JSON.parse(select.value);
    render({ focusFilter: select.dataset.filter });
  });
  return select;
}

function eventChip(label, focusFilter, pressed, onSelect) {
  const chip = button(label, "chip", () => {
    onSelect();
    render({ focusFilter });
  });
  chip.dataset.filter = focusFilter;
  chip.setAttribute("aria-pressed", String(pressed));
  return chip;
}

function openingLine(opening, today, now) {
  const time = opening.time === null ? "" : " " + koreanTime.format(opening.time);
  const status = opensLater(opening, today, now)
    ? statusText(dDay(opening.day - today, "오늘 열림")) : null;
  return el("span", "row-meta opening", opening.label + " " + dateLabel(opening.day) + time,
    status ? " · " : null, status);
}

function eventRowId(item) {
  return "event-" + String(item.id).replace(/[^A-Za-z0-9_-]/g, "_");
}

function calendarEvent(item, deadline) {
  const start = deadline ? item.applyDay : item.startDay;
  const end = deadline ? item.applyDay : item.endDay;
  const date = day => dayDate(day).toISOString().slice(0, 10).replace(/-/g, "");
  const title = deadline ? "신청 마감 · " + item.title : item.title;
  const details = [deadline && item.applyEndTime ? "마감 " + item.applyEndTime : "", item.venue, item.url].filter(Boolean).join("\n");
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (ios) {
    const escape = value => String(value ?? "").replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//chaenggim//KO", "BEGIN:VEVENT",
      "UID:" + escape(item.id + "@chaenggim"), "DTSTAMP:" + new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""),
      "DTSTART;VALUE=DATE:" + date(start), "DTEND;VALUE=DATE:" + date(end + 1), "SUMMARY:" + escape(title),
      "LOCATION:" + escape(item.venue), "DESCRIPTION:" + escape(details), "URL:" + escape(item.url),
      ...(deadline ? ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + escape(title), "TRIGGER:-PT15H", "END:VALARM"] : []),
      "END:VEVENT", "END:VCALENDAR"];
    const url = URL.createObjectURL(new Blob([lines.join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" }));
    const link = el("a");
    link.href = url; link.download = "챙김.ics"; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  } else {
    const params = new URLSearchParams({ action: "TEMPLATE", text: title, dates: date(start) + "/" + date(end + 1),
      details, location: item.venue ?? "", ctz: "Asia/Seoul" });
    window.open("https://calendar.google.com/calendar/render?" + params, "_blank", "noopener,noreferrer");
  }
}

// 유료 공연은 예매처 검색으로도 연결한다. 이미 그 예매처로 가는 안내 버튼이 있으면 겹치지 않게 뺀다.
const ticketSites = [
  ["인터파크(NOL)에서 찾기", /interpark|yanolja/, "https://nol.yanolja.com/discovery/list/search/PRODUCT_CATEGORY_ENTERTAINMENT?q="],
  ["티켓링크에서 찾기", /ticketlink/, "https://www.ticketlink.co.kr/search?query="]
];
function ticketSearch(item) {
  const realms = [...eventRealms["뮤지컬"], ...eventRealms["콘서트"], ...eventRealms["연극"], "아동/가족"];
  if (item.free || item.sample || !realms.includes(item.realm)) return null;
  const name = item.title.match(/[<〈《]([^<>〈〉《》]+)[>〉》]/)?.[1] ?? item.title.replace(/^\s*\[[^\]]*\]\s*/, "");
  return el("div", "sheet-actions event-actions", ...ticketSites.filter(([, host]) => !host.test(item.url ?? ""))
    .map(([label, , base]) => officialLink(base + encodeURIComponent(name.trim()), label, "quiet-button sheet-button")));
}

function openEvent(item) {
  const now = Date.now();
  const today = seoulDay(now);
  const period = periodLabel(item.startDay, item.endDay);
  const start = item.applyOpening;
  const startsLater = applicationStartsLater(start, today, now);
  const applicationFrom = startsLater
    ? dateLabel(start.day) + (start.time === null ? "" : " " + koreanTime.format(start.time)) + "부터" : "";
  const applicationUntil = Number.isFinite(item.applyDay)
    ? "~ " + dateLabel(item.applyDay) +
      "(" + weekdays[dayDate(item.applyDay).getUTCDay()] + ")" + (item.applyEndTime ? " " + item.applyEndTime : "") + " 마감" : "";
  const application = [applicationFrom, applicationUntil].filter(Boolean).join(" ");
  const openings = eventOpenings(item, today, now).filter(opening => !start || opening.label === "티켓 오픈")
    .map(opening => opening.label + " " + dateLabel(opening.day) +
      (opening.time === null ? "" : " " + koreanTime.format(opening.time))).join("\n");
  const target = [item.target, childFitText(familyFit(item, profile, today).child)].filter(Boolean).join(" · ");
  const details = [["기간", period], ["장소", [item.venue, item.placeAddr].filter(Boolean).join("\n")],
    ["지역", [item.sido ? shortEventRegion(item.sido) : "", item.sigungu].filter(Boolean).join(" ")],
    ["대상", target], ["요금", item.free ? "무료" : item.price], ["신청", application],
    ["티켓 오픈", openings], ["분야", item.realm], ["주최", item.host]];
  const list = el("dl", null, ...details.filter(([, content]) => content)
    .map(([term, content]) => el("div", "sheet-section", el("dt", null, term), el("dd", null, content))));
  const deadline = applyOpen(item, today, now);
  const link = officialLink(item.url, deadline ? "신청하러 가기" : "공식 안내 보기", "action");
  const calendar = button(deadline ? "마감일 달력에 넣기" : "달력에 넣기", "quiet-button sheet-button", () => calendarEvent(item, deadline));
  const saved = button("", "quiet-button sheet-button", () => {
    if (savedEvents.has(item.id)) savedEvents.delete(item.id); else savedEvents.add(item.id);
    try { localStorage.setItem("chaenggim.saved", JSON.stringify([...savedEvents])); } catch {}
    savedEventsChanged = true;
    updateSaved();
  });
  function updateSaved() {
    const active = savedEvents.has(item.id);
    saved.textContent = active ? "관심 해제" : "관심 추가";
    saved.setAttribute("aria-pressed", String(active));
  }
  updateSaved();
  let share = null;
  if (officialLink(item.url, "", "") && (navigator.share || navigator.clipboard?.writeText)) {
    share = button("공유", "quiet-button sheet-button", async () => {
      try {
        if (navigator.share) await navigator.share({ title: item.title, text: `${item.title}\n${period} · ${item.venue ?? ""}`, url: item.url });
        else {
          await navigator.clipboard.writeText(item.url);
          share.textContent = "링크 복사됨";
          setTimeout(() => { share.textContent = "공유"; }, 2000);
        }
      } catch (error) { if (error.name !== "AbortError") console.warn("공유하지 못했어요.", error); }
    });
  }
  showSheet(item.title, sampleLabel(item), list,
    el("div", "sheet-actions event-actions", link, calendar, saved, share), ticketSearch(item));
}

function eventRow(item, today, now) {
  const price = item.free ? el("span", "price", "무료") : el("span", "row-meta", item.price);
  const deadline = Number.isFinite(item.applyDay)
    ? el("span", "row-meta", "신청 마감 " + dateLabel(item.applyDay) + (item.applyEndTime ? " " + item.applyEndTime : ""))
    : null;
  const child = childFitText(familyFit(item, profile, today).child);
  const row = rowControl({ open: () => openEvent(item) }, "row event-row", el("span", "row-text",
    el("span", "row-title", item.title), el("span", "row-sub", item.venue),
    child ? el("span", "row-meta child-fit", child) : null,
    el("span", "row-meta", periodLabel(item.startDay, item.endDay)), price, deadline,
    ...eventOpenings(item, today, now).map(opening => openingLine(opening, today, now)), sampleLabel(item)));
  row.id = eventRowId(item);
  return row;
}

function renderEvents(today, now) {
  const events = upcomingEvents(today);
  const near = nearDistricts(profile.sido, profile.sigungu);
  const region = (eventRegion?.[2] && !near ? undefined : eventRegion) ?? ["", ""];  // 공연은 멀리도 가므로 기본은 전국(2026-12-26 사용자)
  const activeNear = region[2] ? near : null;
  const filters = el("div", "filters event-condition-filters");
  filters.setAttribute("role", "group");
  filters.setAttribute("aria-label", "공연 조건");
  const family = eventFamilyFilter ?? Boolean(profile.birthYear || profile.childBirthYears?.length);
  filters.append(eventChip("우리 가족", "event-condition-family", family, () => {
    eventFamilyFilter = !family;
  }));
  for (const [key, label] of Object.entries(eventFilters)) {
    if (key === "vacation" && eventFilter !== key && !showVacation(today)) continue;
    filters.append(eventChip(label, "event-condition-" + key, eventFilter === key, () => {
      eventFilter = key;
      eventShelf = null;
    }));
  }
  const savedCount = new Set(events.filter(item => savedEvents.has(item.id)).map(item => item.id)).size;
  if (savedCount || eventFilter === "saved") filters.append(eventChip(`관심 ${savedCount}`, "event-condition-saved",
    eventFilter === "saved", () => { eventFilter = "saved"; }));
  const results = el("div", null, ...eventResults(events, today, now, region, activeNear, family));
  const search = inputField("행사 검색", "event-search", eventQuery, {
    id: "event-search", type: "search", placeholder: "행사 이름, 장소"
  });
  search.addEventListener("input", event => {
    eventQuery = event.target.value;
    results.replaceChildren(...eventResults(events, today, now, region, activeNear, family));
  });
  const find = el("div", "event-find", search, eventRegionSelect(events, region, near));
  return [pageHead("공연"), find, filters, dataNotice(eventDataKeys), results];
}

// 포스터 · 조건·검색이 없을 때 공연 탭 첫 화면(2026-12-26 사용자가 고른 시안 A).
const posterRealms = new Set(["뮤지컬", "콘서트", "연극", "전시", "축제"].flatMap(key => eventRealms[key]));
const ENDING_DAYS = 9;
// loading="lazy"는 화면 한참 아래까지 미리 받아(첫 화면 13MB) 보일 때만 받는다.
const posterLoader = new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    posterLoader.unobserve(target);
    target.src = target.dataset.src;
  }
}, { rootMargin: "120px" });

function posterWhen(item, today) {
  const word = day => day === today ? "오늘" : day === today + 1 ? "내일" : null;
  if (item.startDay >= today) {
    const start = word(item.startDay);
    if (!start) return el("span", "row-meta", periodLabel(item.startDay, item.endDay));
    return el("span", "row-meta", el("span", "countdown", start),
      item.endDay > item.startDay ? " ~ " + dateLabel(item.endDay) : null);
  }
  const left = item.endDay - today;
  if (left > ENDING_DAYS) return el("span", "row-meta", "~ " + dateLabel(item.endDay));
  const end = word(item.endDay);
  return el("span", "row-meta", el("span", "countdown", end ? end + "까지" : left + "일 남음"),
    end ? null : " · ~ " + dateLabel(item.endDay));
}

function posterCard(item, today) {
  const poster = el("span", "poster");
  const title = item.title.replace(/^\s*(?:\[[^\]]*\]\s*)+/, "") || item.title;
  const showTitle = () => poster.replaceChildren(el("span", null, title));
  if (/^https:\/\//i.test(item.image ?? "")) {
    const image = el("img");
    image.alt = "";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", showTitle);
    image.dataset.src = item.image;
    posterLoader.observe(image);
    poster.append(image);
  } else showTitle();
  const child = childFitText(familyFit(item, profile, today).child);
  return rowControl({ open: () => openEvent(item) }, "poster-card", poster, el("span", "poster-title", title),
    el("span", "row-meta", [item.sido ? shortEventRegion(item.sido) : "", item.venue].filter(Boolean).join(" · ")),
    posterWhen(item, today), child ? el("span", "row-meta child-fit", child) : null);
}

function posterShelves(matches, today) {
  const shows = eventCategory === "전체" ? matches.filter(item => posterRealms.has(item.realm)) : matches;
  const byEnd = (a, b) => a.endDay - b.endDay;
  return {
    soon: { title: "곧 시작해요", items: shows.filter(item => item.startDay >= today) },
    ends: { title: "곧 끝나요", items: shows.filter(item => item.startDay < today && item.endDay >= today &&
      item.endDay <= today + ENDING_DAYS).sort(byEnd) },
    free: { title: "무료로 봐요", items: shows.filter(item => item.free === true && item.endDay >= today).sort(byEnd) }
  };
}

function openShelf(key) {
  eventShelf = key;
  render();
  window.scrollTo(0, 0);
  main.querySelector(".shelf-head button")?.focus({ preventScroll: true });
}

function posterHome(shelves, total, today) {
  const nodes = [];
  const heroes = shelves.soon.items.slice(0, 6);
  if (heroes.length) nodes.push(el("div", "hero", ...heroes.map(item => posterCard(item, today))));
  for (const [key, { title, items }] of Object.entries(shelves)) {
    const rail = (key === "soon" ? items.slice(heroes.length) : items).slice(0, 10);
    if (!rail.length) continue;
    const all = button("전체 " + items.length, "quiet-button", () => openShelf(key));
    all.setAttribute("aria-label", title + " 전체 " + items.length + "건 보기");
    nodes.push(el("section", null, el("div", "poster-head", el("h2", null, title), all),
      el("div", "rail", ...rail.map(item => posterCard(item, today)))));
  }
  nodes.push(button("날짜순으로 모두 보기 " + total, "quiet-button all-events", () => openShelf("all")));
  return nodes;
}

function posterWall(items, today) {
  let shownCount = BENEFIT_PAGE_SIZE;
  const wall = el("div", "wall", ...items.slice(0, shownCount).map(item => posterCard(item, today)));
  const more = button("더 보기", "quiet-button all-events", () => {
    const next = items.slice(shownCount, shownCount + BENEFIT_PAGE_SIZE).map(item => posterCard(item, today));
    wall.append(...next);
    shownCount += BENEFIT_PAGE_SIZE;
    next[0]?.focus();
    if (shownCount >= items.length) more.remove();
  });
  return items.length > shownCount ? [wall, more] : [wall];
}

function eventResults(events, today, now, region, near, family) {
  const [sido, sigungu] = region;
  const terms = eventQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const counts = new Map();
  const matches = [];
  let total = 0;
  for (const item of events) {
    if (sido && (item.sido !== sido || (sigungu && !inDistrict(item, sigungu)))) continue;
    if (near && !Number.isFinite(districtRank(item, near))) continue;
    if (!eventMatches(item, today, now)) continue;
    const searchable = [item.title, item.venue, item.host, item.placeAddr, item.realm, item.sigungu].join(" ").toLowerCase();
    if (!terms.every(term => searchable.includes(term))) continue;
    if (family) {
      const fit = familyFit(item, profile, today);
      if (eventFilter === "vacation" ? !fit.child : !fit.fits) continue;
    }
    total++;
    const categories = eventCategories(item);
    for (const category of categories) counts.set(category, (counts.get(category) ?? 0) + 1);
    if (eventCategory === "전체" || categories.includes(eventCategory)) matches.push(item);
  }

  const categories = el("div", "filters event-category-filters");
  categories.setAttribute("role", "group");
  categories.setAttribute("aria-label", "분야");
  for (const key of ["전체", ...Object.keys(eventRealms), "기타"]) {
    const count = key === "전체" ? total : counts.get(key) ?? 0;
    if (!count && key !== "전체" && key !== eventCategory) continue;
    categories.append(eventChip(`${key} ${count}`, "event-category-" + key, eventCategory === key, () => {
      eventCategory = key;
      eventSub = "전체";
    }));
  }
  let subTabs = null;
  const subs = eventSubs[eventCategory];
  if (subs) {
    const sub = subs[eventSub] ? eventSub : "전체";
    subTabs = el("div", "filters event-category-filters event-sub-filters");
    subTabs.setAttribute("role", "group");
    subTabs.setAttribute("aria-label", eventCategory + " 세부 분야");
    for (const [key, test] of [["전체", () => true], ...Object.entries(subs)]) {
      const count = matches.filter(test).length;
      if (!count && key !== "전체" && key !== sub) continue;
      subTabs.append(eventChip(`${key} ${count}`, "event-sub-" + key, sub === key, () => { eventSub = key; }));
    }
    if (sub !== "전체") matches.splice(0, matches.length, ...matches.filter(subs[sub]));
  }
  const tabs = [categories, subTabs].filter(Boolean);

  const compare = eventFilter === "apply" ? (a, b) => compareApplicationStarts(b, a)
    : (a, b) => Number(yearLongEvent(a)) - Number(yearLongEvent(b)) || a.startDay - b.startDay;
  matches.sort((a, b) => compare(a, b) || (near ? districtRank(a, near) - districtRank(b, near) : 0));
  let shelfHead = null;
  if (eventFilter === "all" && !terms.length && matches.length) {
    const shelves = posterShelves(matches, today);
    if (!eventShelf && Object.values(shelves).some(shelf => shelf.items.length)) {
      return [...tabs, ...posterHome(shelves, matches.length, today)];
    }
    if (eventShelf) {
      const shelf = shelves[eventShelf];
      const count = shelf ? shelf.items.length : matches.length;
      shelfHead = el("div", "poster-head shelf-head", el("h2", null, (shelf?.title ?? "날짜순") + " " + count),
        button("포스터 첫 화면", "quiet-button text-button", () => openShelf(null)));
      if (shelf) {
        return [...tabs, shelfHead, ...(count ? posterWall(shelf.items, today)
          : [el("p", "state", "이 분야에는 아직 없어요")])];
      }
    }
  }
  // 전국·전체면 1천 줄이 넘어 휴대폰이 버벅이므로 지원금 탭처럼 40줄씩 그린다.
  let shownCount = BENEFIT_PAGE_SIZE;
  const row = item => ({ day: item.startDay < today ? null : item.startDay, control: eventRow(item, today, now) });
  const list = datedListing(matches.slice(0, shownCount).map(row), today);
  const more = button("더 보기", "quiet-button text-button card-link", () => {
    const next = matches.slice(shownCount, shownCount + BENEFIT_PAGE_SIZE).map(row);
    list.append(...datedItems(next, today, row(matches[shownCount - 1]).day));
    shownCount += BENEFIT_PAGE_SIZE;
    next[0]?.control.focus();
    if (shownCount >= matches.length) more.parentElement.remove();
  });
  const results = matches.length ? el("div", "card list-card", list,
    matches.length > shownCount ? el("div", "list-more", more) : null)
    : el("div", "state", el("p", null, terms.length ? "검색 결과가 없어요" : "조건에 맞는 행사가 없어요"),
      button("조건 초기화", "quiet-button text-button", () => {
        eventFilter = "all";
        eventFamilyFilter = true;
        eventCategory = "전체";
        eventSub = "전체";
        eventRegion = ["", ""];
        eventQuery = "";
        render({ focusFilter: "event-condition-all" });
      }));
  return [...tabs, shelfHead, results].filter(Boolean);
}

// 시트 · 상세 정보와 프로필은 같은 하단 대화상자를 사용한다.
const sheet = document.querySelector("#sheet");
let sheetOpener = null;

function showSheet(title, context, ...body) {
  if (!sheet.open) sheetOpener = document.activeElement;
  const heading = el("h2", null, title);
  heading.id = "sheet-title";
  heading.tabIndex = -1;
  sheet.replaceChildren(el("div", "sheet-head", button("닫기", "quiet-button", () => sheet.close())),
    el("div", "sheet-intro", heading, context), ...body);
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  heading.focus({ preventScroll: true });
}

function showDetail(title, sample, details, url, { linkLabel = "공식 안내 보기", note = null } = {}) {
  const label = sampleLabel({ sample });
  const list = el("dl", null, ...details.filter(([, content]) => content)
    .map(([term, content]) => el("div", "sheet-section", el("dt", null, term), el("dd", null, content))));
  const link = officialLink(url, linkLabel, "action");
  const context = label && note ? el("div", "heading-line", label, note) : label ?? note;
  showSheet(title, context, list,
    link ? el("div", "sheet-actions", link) : null);
}

sheet.addEventListener("close", () => {
  // 공연 탭을 통째로 다시 그리면 '더 보기'로 펼친 목록이 접히며 맨 위로 튀므로, 관심 목록을 보는 중일 때만 다시 그린다.
  if (savedEventsChanged && (location.hash !== "#events" || eventFilter === "saved")) render();
  savedEventsChanged = false;
  const fallback = document.getElementById(sheetOpener?.id) ?? document.querySelector("#profile-button");
  (sheetOpener?.isConnected ? sheetOpener : fallback)?.focus({ preventScroll: true });
  sheetOpener = null;
});
// 바깥 누르기 닫기는 closedby="any"가 맡고, 이를 모르는 브라우저에서만 직접 닫는다.
if (!("closedBy" in HTMLDialogElement.prototype)) sheet.addEventListener("click", event => {
  if (event.target !== sheet) return;
  const bounds = sheet.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top) sheet.close();
});

// 라우터 · 해시 탭과 공통 화면 요소를 관리한다.
const main = document.querySelector("#main");
const tabLinks = [...document.querySelectorAll(".tab-inner a")];
const views = { today: renderToday, picks: renderPicks, benefits: renderBenefits, taxes: renderTaxes, events: renderEvents };

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter(child => child != null));
  return node;
}

function button(label, className, action) {
  const node = el("button", className, label);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function officialLink(url, label, className) {
  if (typeof url !== "string" || !/^https:\/\//i.test(url)) return null;
  const node = el("a", className, label);
  node.href = url;
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  return node;
}

function sampleLabel(item) {
  return item.sample ? el("span", "sample", "예시 데이터") : null;
}

function statusText(status) {
  const countdown = status.startsWith("D-") || status === "오늘 마감" || status === "오늘 열림";
  return el("span", countdown ? "status countdown" : "status", status);
}

function rowControl(item, className, ...content) {
  const control = item.open ? button("", className, item.open) : officialLink(item.url, null, className);
  const row = control ?? el("div", className);
  row.append(...content.filter(child => child != null));
  return row;
}

function pageHead(title, description, action) {
  return el("header", "page-head", el("div", "heading-line", el("h1", null, title), action), description);
}

function listing(rows) {
  return el("ul", "perforated", ...rows.map(row => el("li", null, row)));
}

function render(options = {}) {
  const hash = location.hash.slice(1);
  const tab = Object.hasOwn(views, hash) ? hash : "today";
  const now = Date.now();
  const today = seoulDay(now);
  const previousScroll = options.retainControls ? main.querySelector(".months")?.scrollLeft : null;
  for (const link of tabLinks) {
    if (link.hash === "#" + (tab === "picks" ? "today" : tab)) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (pendingLoads) {
    const notice = el("p", "state", "일정을 불러오는 중이에요.");
    notice.setAttribute("role", "status");
    main.replaceChildren(notice);
    return;
  }
  main.replaceChildren(...views[tab](today, now).filter(node => node != null));
  const months = main.querySelector(".months");
  if (months) {
    const month = months.querySelector('[aria-current="date"]');
    months.scrollLeft = previousScroll ?? month.offsetLeft - months.offsetLeft;
  }
  if (options.focusMonth) main.querySelector('[data-month="' + options.focusMonth + '"]')?.focus({ preventScroll: true });
  if (options.focusFilter) main.querySelector('[data-filter="' + options.focusFilter + '"]')?.focus();
  if (options.focusMain) main.focus({ preventScroll: true });
}

let refreshTimer;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  const now = Date.now();
  const today = seoulDay(now);
  const midnight = (today + 1) * DAY_MS - SEOUL_OFFSET;
  const nextOpening = eventDataKeys.flatMap(key => data[key].flatMap(item => eventOpenings(item, today, now)))
    .map(opening => opening.time)
    .filter(time => time > now).reduce((soonest, time) => Math.min(soonest, time), midnight);
  refreshTimer = setTimeout(() => {
    render();
    scheduleRefresh();
  }, nextOpening - now + 20);
}

document.querySelector("#profile-button").addEventListener("click", openProfile);
window.addEventListener("hashchange", () => {
  if (location.hash !== "#benefits") benefitSortByDeadline = false;
  window.scrollTo(0, 0);
  render({ focusMain: true });
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    render();
    scheduleRefresh();
  }
});
loadData();

if ("serviceWorker" in navigator) {
  // 설치 앱은 저장해 둔 옛 화면부터 띄우고, 뒤로 보냈다 다시 켤 때는 새 버전을 확인하지 않는다.
  // 그래서 다시 보일 때마다(30분에 한 번) 새 버전을 확인하고, 새 버전이 자리 잡으면 한 번 새로 고친다.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;  // 첫 설치 때는 새로 고치지 않는다
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register("./sw.js").then(registration => {
    let checked = Date.now();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible" || Date.now() - checked < 30 * 60 * 1000) return;
      checked = Date.now();
      registration.update().catch(() => {});
    });
  }).catch(error => console.warn("오프라인 기능을 시작할 수 없어요.", error));
}

// 설치 · 크롬이 설치를 허락하면 바로 설치 창을 띄우고, 아니면 방법을 보여 준다.
let installPrompt = null;
const installButton = document.querySelector("#install-button");
const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
installButton.hidden = installed;
addEventListener("beforeinstallprompt", event => { event.preventDefault(); installPrompt = event; });
addEventListener("appinstalled", () => { installButton.hidden = true; installPrompt = null; });
installButton.addEventListener("click", async () => {
  if (installPrompt) {
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    installPrompt = null;
    return;
  }
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const steps = ios ? ["사파리 아래쪽 공유 버튼을 눌러요", "‘홈 화면에 추가’를 눌러요"]
    : ["크롬 오른쪽 위 점 세 개 메뉴를 눌러요", "‘앱 설치’ 또는 ‘홈 화면에 추가’를 눌러요"];
  showSheet("앱으로 설치", el("p", null, "카카오톡이나 삼성 인터넷에서 열었다면 크롬으로 다시 열어 주세요."),
    el("ol", "install-steps", ...steps.map(step => el("li", null, step))));
});
