import { compareGuess, compareTitle } from "./comparison.js";
import { selectImportantTags } from "./catalog.js";
const fameTierPoolSizes = {
  hot: 50,
  novice: 100,
  standard: 250,
  veteran: 500,
  experienced: 750,
  master: 1024
};
function visualNovelScore(visualNovel) {
  const rating = visualNovel.vndbRating ?? visualNovel.bangumiRating ?? 0;
  const votes = (visualNovel.vndbVoteCount ?? 0) + (visualNovel.bangumiVoteCount ?? 0);
  return Math.round(rating * 1e9) + votes;
}
function hasBangumiMetrics(visualNovel) {
  return visualNovel.bangumiRating != null && visualNovel.bangumiVoteCount != null;
}
let rankingCache = null;
function catalogRanking(catalog) {
  if (rankingCache && rankingCache.catalog === catalog)
    return rankingCache.rankById;
  const byCompositeScore = (left, right) => visualNovelScore(right) - visualNovelScore(left) || left.title.localeCompare(right.title);
  const bangumiPriority = catalog.filter(hasBangumiMetrics).sort(
    (left, right) => right.bangumiVoteCount - left.bangumiVoteCount || right.bangumiRating - left.bangumiRating || byCompositeScore(left, right)
  ).slice(0, fameTierPoolSizes.veteran);
  const priorityIds = new Set(
    bangumiPriority.map((visualNovel) => visualNovel.id)
  );
  const remainder = catalog.filter((visualNovel) => !priorityIds.has(visualNovel.id)).sort(byCompositeScore);
  const sorted = [...bangumiPriority, ...remainder];
  const rankById = /* @__PURE__ */ new Map();
  sorted.forEach((visualNovel, index) => rankById.set(visualNovel.id, index));
  rankingCache = { catalog, rankById };
  return rankById;
}
function fameTierPoolIncludes(catalog, visualNovel, tier) {
  const rank = catalogRanking(catalog).get(visualNovel.id);
  return rank !== void 0 && rank < fameTierPoolSizes[tier];
}
function normalizedSet(values) {
  return new Set(
    (values ?? []).map(
      (value) => value.normalize("NFKC").trim().toLocaleLowerCase()
    )
  );
}
function createSessionId() {
  const runtime = globalThis;
  return runtime.crypto?.randomUUID?.() ?? `game-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
function visualNovelForRules(visualNovel, rules) {
  const importantTags = selectImportantTags(
    visualNovel.tagDetails,
    visualNovel.tags,
    rules.pool.maxTagSpoilerLevel
  );
  return {
    ...structuredClone(visualNovel),
    tags: importantTags.map((tag) => tag.name),
    tagDetails: importantTags
  };
}
function stringLanguagePriority(value) {
  let kana = 0;
  let cjk = 0;
  let latin = 0;
  for (const character of Array.from(value)) {
    const code = character.codePointAt(0) ?? 0;
    if (code >= 12352 && code <= 12543 || code >= 12784 && code <= 12799) {
      kana += 1;
    } else if (code >= 19968 && code <= 40959) {
      cjk += 1;
    } else if (/[a-zA-Z]/.test(character)) {
      latin += 1;
    }
  }
  if (kana > 0) return 1;
  if (cjk > 0) return 0;
  if (latin > 0) return 2;
  return 3;
}
function displayTitleForVisualNovel(visualNovel) {
  const candidates = [visualNovel.title, ...visualNovel.aliases ?? []];
  let best = visualNovel.title;
  let bestPriority = stringLanguagePriority(best);
  for (const candidate of candidates) {
    const priority = stringLanguagePriority(candidate);
    if (priority < bestPriority) {
      best = candidate;
      bestPriority = priority;
    }
  }
  return best;
}
function visualNovelRegion(visualNovel) {
  const languages = (visualNovel.languages ?? []).map(
    (language) => language.toLowerCase()
  );
  if (languages.length === 0) return "japan";
  if (languages.some((language) => language === "ja" || language === "jp")) {
    return "japan";
  }
  const allChinese = languages.every(
    (language) => language === "zh" || language.startsWith("zh-")
  );
  return allChinese ? "china" : "west";
}
function filterAnswerPool(catalog, rules) {
  const included = normalizedSet(rules.pool.includeTags);
  const excluded = normalizedSet(rules.pool.excludeTags);
  return catalog.filter((visualNovel) => {
    const region = visualNovelRegion(visualNovel);
    if (region === "china" && !rules.pool.includeChina) return false;
    if (region === "west" && !rules.pool.includeWest) return false;
    if (visualNovel.isOtome && !rules.pool.includeOtome) return false;
    return fameTierPoolIncludes(catalog, visualNovel, rules.pool.fameTier) && (!rules.pool.allAgesOnly || visualNovel.ageRating === "all_ages");
  }).map((visualNovel) => visualNovelForRules(visualNovel, rules)).filter((visualNovel) => {
    const tags = normalizedSet(visualNovel.tags);
    if ([...excluded].some((tag) => tags.has(tag))) return false;
    if (included.size === 0) return true;
    return rules.pool.tagMode === "all" ? [...included].every((tag) => tags.has(tag)) : [...included].some((tag) => tags.has(tag));
  });
}
function createGameSession(catalog, rules, options = {}) {
  const pool = filterAnswerPool(catalog, rules);
  if (pool.length === 0) throw new Error("EMPTY_ANSWER_POOL");
  const random = options.random ?? Math.random;
  const index = Math.min(
    pool.length - 1,
    Math.max(0, Math.floor(random() * pool.length))
  );
  const answerOptions = {};
  if (options.now !== void 0) answerOptions.now = options.now;
  if (options.id !== void 0) answerOptions.id = options.id;
  return createGameSessionForAnswer(
    pool[index],
    rules,
    answerOptions
  );
}
function createGameSessionForAnswer(answer, rules, options = {}) {
  const startedAt = options.now ?? /* @__PURE__ */ new Date();
  return {
    id: options.id ?? createSessionId(),
    status: "active",
    rules: structuredClone(rules),
    answer: structuredClone(answer),
    guesses: [],
    startedAt: startedAt.toISOString(),
    deadlineAt: new Date(
      startedAt.getTime() + rules.roundTimeSeconds * 1e3
    ).toISOString(),
    finishedAt: null
  };
}
function dailyDateString(now = /* @__PURE__ */ new Date()) {
  return now.toISOString().slice(0, 10);
}
function dailySeedIndex(dateString, poolSize) {
  let hash = 2166136261;
  for (let index = 0; index < dateString.length; index += 1) {
    hash ^= dateString.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash % poolSize;
}
function dailyAnswerForDate(catalog, rules, dateString) {
  const pool = filterAnswerPool(catalog, rules);
  if (pool.length === 0) throw new Error("EMPTY_ANSWER_POOL");
  return pool[dailySeedIndex(dateString, pool.length)];
}
function createDailyGameSession(catalog, rules, dateString, options = {}) {
  const answer = dailyAnswerForDate(catalog, rules, dateString);
  return createGameSessionForAnswer(answer, rules, options);
}
function submitGuess(session, guessedVisualNovel, now = /* @__PURE__ */ new Date()) {
  if (session.status !== "active")
    return { ok: false, error: "GAME_FINISHED", game: session };
  if (now.getTime() > Date.parse(session.deadlineAt)) {
    const expired = {
      ...session,
      status: "expired",
      finishedAt: now.toISOString()
    };
    return { ok: false, error: "GAME_EXPIRED", game: expired };
  }
  if (session.guesses.some(
    (guess2) => guess2.visualNovelId === guessedVisualNovel.id
  )) {
    return { ok: false, error: "DUPLICATE_GUESS", game: session };
  }
  const preparedGuess = visualNovelForRules(guessedVisualNovel, session.rules);
  const isCorrect = preparedGuess.id === session.answer.id;
  const guess = {
    guessNumber: session.guesses.length + 1,
    visualNovelId: preparedGuess.id,
    title: preparedGuess.title,
    displayTitle: displayTitleForVisualNovel(preparedGuess),
    titleStatus: compareTitle(preparedGuess, session.answer),
    comparison: compareGuess(
      preparedGuess,
      session.answer,
      session.rules.comparisonKeys
    ),
    isCorrect,
    guessedAt: now.toISOString()
  };
  const guesses = [...session.guesses, guess];
  const exhausted = guesses.length >= session.rules.maxGuesses;
  const finished = isCorrect || exhausted;
  const game = {
    ...session,
    guesses,
    status: isCorrect ? "won" : exhausted ? "lost" : "active",
    finishedAt: finished ? now.toISOString() : null
  };
  return { ok: true, game, guess };
}
function publicGameSession(session, options = {}) {
  const revealAnswer = session.status !== "active" && !(options.hideAnswer ?? false);
  return {
    id: session.id,
    status: session.status,
    rules: structuredClone(session.rules),
    guesses: structuredClone(session.guesses),
    startedAt: session.startedAt,
    deadlineAt: session.deadlineAt,
    finishedAt: session.finishedAt,
    attemptsLeft: Math.max(
      0,
      session.rules.maxGuesses - session.guesses.length
    ),
    ...revealAnswer ? {
      answer: {
        id: session.answer.id,
        title: session.answer.title,
        displayTitle: displayTitleForVisualNovel(session.answer)
      }
    } : {}
  };
}
export {
  catalogRanking,
  createDailyGameSession,
  createGameSession,
  createGameSessionForAnswer,
  dailyAnswerForDate,
  dailyDateString,
  dailySeedIndex,
  displayTitleForVisualNovel,
  fameTierPoolIncludes,
  fameTierPoolSizes,
  filterAnswerPool,
  publicGameSession,
  stringLanguagePriority,
  submitGuess,
  visualNovelForRules,
  visualNovelRegion,
  visualNovelScore
};
