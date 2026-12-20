import {
  PRIORITY_SHARE,
  PRIORITY_ZONES,
  QUESTIONS_FILE_NAME,
} from "#core/config.ts";
import {
  CHOICE_COUNT,
  HIDDEN_QUESTIONS_STORAGE_KEY,
  ZOOM_AREA_SCALE,
} from "../config.ts";
import { distanceM } from "#core/algorithms/roads/geo.ts";
import { photoUrl } from "./mapillary.ts";
import { createMiniMap } from "./minimap.ts";
import { SIGN_TYPES, signByCode, type SignType } from "#core/data/signs.ts";
import { TEXT } from "./text.ts";
import type { Box, Question, QuestionBank } from "#core/data/questions.ts";

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id} in index.html`);
  return element as T;
}

const photoElement = byId<HTMLImageElement>("photo");
const boxElement = byId<HTMLDivElement>("box");
const zoomElement = byId<HTMLDivElement>("zoom");
const statusElement = byId<HTMLParagraphElement>("status");
const choicesElement = byId<HTMLDivElement>("choices");
const resultElement = byId<HTMLParagraphElement>("result");
const metaElement = byId<HTMLParagraphElement>("meta");
const scoreElement = byId<HTMLParagraphElement>("score");
const streetElement = byId<HTMLParagraphElement>("street");
const showOnMap = createMiniMap(byId("minimap"));
const nextButton = byId<HTMLButtonElement>("next");
const hideButton = byId<HTMLButtonElement>("hide");

// --- State ---

const hiddenIds = new Set<string>(JSON.parse(localStorage.getItem(HIDDEN_QUESTIONS_STORAGE_KEY) ?? "[]"));
const score = { correct: 0, total: 0 };
let current: Question | null = null;

function hideQuestion(question: Question): void {
  hiddenIds.add(question.id);
  localStorage.setItem(HIDDEN_QUESTIONS_STORAGE_KEY, JSON.stringify([...hiddenIds]));
}

// --- Pure helpers ---

const randomItem = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)] as T;
const shuffled = <T>(items: readonly T[]): T[] => [...items].sort(() => Math.random() - 0.5);
const percent = (share: number): string => `${share * 100}%`;
const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

const isInPriorityZone = (question: Question): boolean =>
  PRIORITY_ZONES.some((zone) => distanceM(zone, question) <= zone.radiusM);

/** A group question is listed under each of its sign types. */
function groupByCode(questions: readonly Question[]): Map<string, Question[]> {
  const groups = new Map<string, Question[]>();
  for (const question of questions) {
    for (const code of new Set(question.codes)) groups.set(code, [...(groups.get(code) ?? []), question]);
  }
  return groups;
}

/** Random sign type first, then a random question of it, so common signs do not fill the quiz. */
function pickByType(questions: readonly Question[]): Question {
  const byCode = groupByCode(questions);
  return randomItem(byCode.get(randomItem([...byCode.keys()])) ?? []);
}

/** Mostly from the priority zones, sometimes from the whole city. */
function pickQuestion(questions: readonly Question[]): Question {
  const zone = questions.filter(isInPriorityZone);
  const useZone = zone.length > 0 && Math.random() < PRIORITY_SHARE;
  return pickByType(useZone ? zone : questions);
}

/** One answer: the sign codes of a pole side, top to bottom. */
type Choice = readonly string[];

const choiceKey = (choice: Choice): string => choice.join("+");

/** The right answer with one sign swapped for a random other sign: close enough to make you look. */
function nearMiss(answer: Choice): Choice {
  const position = Math.floor(Math.random() * answer.length);
  const other = randomItem(SIGN_TYPES.filter((type) => !answer.includes(type.code)));
  return answer.map((code, index) => (index === position ? other.code : code));
}

/** The right answer plus CHOICE_COUNT - 1 different near misses, in random order. */
function choicesFor(answer: Choice): Choice[] {
  const byKey = new Map([[choiceKey(answer), answer]]);
  while (byKey.size < CHOICE_COUNT) {
    const miss = nearMiss(answer);
    byKey.set(choiceKey(miss), miss);
  }
  return shuffled([...byKey.values()]);
}

const signLabel = (sign: SignType): string => `${sign.zh} · ${sign.de} (${sign.code})`;
/** One line per sign, top to bottom. */
const choiceLabel = (choice: Choice): string => choice.map((code) => signLabel(signByCode(code))).join("\n");
const questionText = (question: Question): string => (question.codes.length > 1 ? TEXT.questionGroup : TEXT.question);

/** The red box, placed over the photo in shares of its size. */
function boxPosition(box: Box): Partial<CSSStyleDeclaration> {
  return { left: percent(box.left), top: percent(box.top), width: percent(box.width), height: percent(box.height) };
}

/** The part of the photo around the box, ZOOM_AREA_SCALE times the box, kept inside the photo. */
function zoomArea(box: Box): Box {
  const width = Math.min(box.width * ZOOM_AREA_SCALE, 1);
  const height = Math.min(box.height * ZOOM_AREA_SCALE, 1);
  const left = clamp(box.left + box.width / 2 - width / 2, 0, 1 - width);
  const top = clamp(box.top + box.height / 2 - height / 2, 0, 1 - height);
  return { left, top, width, height };
}

/** CSS background that shows only `area` of the photo. */
function zoomBackground(url: string, area: Box, photoAspect: number): Partial<CSSStyleDeclaration> {
  const positionX = area.width < 1 ? area.left / (1 - area.width) : 0;
  const positionY = area.height < 1 ? area.top / (1 - area.height) : 0;
  return {
    backgroundImage: `url("${url}")`,
    backgroundSize: `${percent(1 / area.width)} ${percent(1 / area.height)}`,
    backgroundPosition: `${percent(positionX)} ${percent(positionY)}`,
    aspectRatio: String((area.width / area.height) * photoAspect),
  };
}

function metaLabel(question: Question): string {
  const date = `${TEXT.photoDate}: ${question.capturedAt.slice(0, 7)}`;
  return isInPriorityZone(question) ? `${TEXT.priorityZone} · ${date}` : date;
}

// --- Rendering ---

function renderScore(): void {
  scoreElement.textContent = `${TEXT.score}: ${score.correct} / ${score.total}`;
}

function renderChoices(question: Question): void {
  choicesElement.replaceChildren(
    ...choicesFor(question.codes).map((choice) => {
      const button = document.createElement("button");
      button.textContent = choiceLabel(choice);
      button.addEventListener("click", () => answer(question, choice, button));
      return button;
    }),
  );
}

function answer(question: Question, picked: Choice, button: HTMLButtonElement): void {
  const isCorrect = choiceKey(picked) === choiceKey(question.codes);
  score.total += 1;
  if (isCorrect) score.correct += 1;
  for (const choice of choicesElement.querySelectorAll("button")) choice.disabled = true;
  button.classList.add(isCorrect ? "correct" : "wrong");
  resultElement.textContent = isCorrect ? TEXT.correct : `${TEXT.wrong}\n${choiceLabel(question.codes)}`;
  renderScore();
}

async function showPhoto(question: Question): Promise<void> {
  const url = await photoUrl(question.imageId);
  photoElement.src = url;
  await photoElement.decode();
  const photoAspect = photoElement.naturalWidth / photoElement.naturalHeight;
  Object.assign(boxElement.style, boxPosition(question.box));
  Object.assign(zoomElement.style, zoomBackground(url, zoomArea(question.box), photoAspect));
}

// --- Quiz flow ---

async function nextQuestion(bank: QuestionBank): Promise<void> {
  statusElement.textContent = TEXT.loading;
  resultElement.textContent = "";
  choicesElement.replaceChildren();

  const visible = bank.questions.filter((question) => !hiddenIds.has(question.id));
  if (visible.length === 0) {
    statusElement.textContent = TEXT.noQuestions;
    return;
  }
  const requested = new URLSearchParams(location.search).get("id");
  const question = (!current && visible.find(q => q.id === requested)) || pickQuestion(visible);
  current = question;
  showOnMap(question);
  streetElement.textContent = `📍 ${question.street}`;
  try { await showPhoto(question); } catch {
    photoElement.removeAttribute("src");
    zoomElement.style.backgroundImage="";
    boxElement.style.display="none";
    statusElement.textContent = "无法加载街景，请检查网络和 Mapillary 配置，或试试下一题。";
    return;
  }
  boxElement.style.display="";
  statusElement.textContent = questionText(question);
  metaElement.textContent = metaLabel(question);
  renderChoices(question);
}

async function start(): Promise<void> {
  document.title = TEXT.title;
  byId("title").textContent = TEXT.title;
  byId("zoom-label").textContent = TEXT.zoom;
  byId("attribution").textContent = TEXT.attribution;
  nextButton.textContent = TEXT.next;
  hideButton.textContent = TEXT.hide;
  renderScore();

  const response = await fetch(QUESTIONS_FILE_NAME);
  if (!response.ok) throw new Error(`${QUESTIONS_FILE_NAME} is missing: run npm run questions`);
  const bank = (await response.json()) as QuestionBank;

  const showNext = () => nextQuestion(bank);
  nextButton.addEventListener("click", showNext);
  hideButton.addEventListener("click", () => {
    if (current) hideQuestion(current);
    void showNext();
  });
  await showNext();
}

await start();
