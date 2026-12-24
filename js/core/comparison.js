const orderedPlaytime = [
  "very_short",
  "short",
  "medium",
  "long",
  "very_long"
];
const numericKeys = /* @__PURE__ */ new Set([
  "releaseYear",
  "vndbRating",
  "bangumiRating",
  "vndbVoteCount",
  "bangumiVoteCount"
]);
const setKeys = /* @__PURE__ */ new Set([
  "publisher",
  "scenarioWriter",
  "artist",
  "heroineHairColor",
  "platforms",
  "languages",
  "tags"
]);
function normalize(value) {
  return value.normalize("NFKC").trim().toLocaleLowerCase();
}
const voteTierThresholds = {
  vndbVoteCount: [50, 250, 500, 1e3, 2500, 4e3],
  bangumiVoteCount: [300, 1e3, 3e3, 6e3]
};
function normalizedValues(values) {
  return new Set(values.map(normalize).filter(Boolean));
}
function quantityHint(guessSize, answerSize) {
  return answerSize > guessSize ? "more" : answerSize < guessSize ? "fewer" : void 0;
}
function compareSets(key, guess, answer, hintMode = "count") {
  const answerByNormalized = new Map(
    answer.map((value) => [normalize(value), value])
  );
  const overlap = guess.filter((value) => answerByNormalized.has(normalize(value))).map((value) => answerByNormalized.get(normalize(value)));
  const guessValues = normalizedValues(guess);
  const answerValues = normalizedValues(answer);
  const exact = guessValues.size === answerValues.size && overlap.length === answerValues.size;
  const hint = overlap.length === 0 || exact || hintMode === "none" ? void 0 : hintMode === "more_only" ? answerValues.size > guessValues.size ? "more" : void 0 : quantityHint(guessValues.size, answerValues.size);
  return {
    key,
    status: exact ? "exact" : overlap.length > 0 ? "partial" : "miss",
    ...hint ? { hint } : {},
    overlap,
    guessValue: guess
  };
}
function compareDeveloper(guess, answer) {
  const guessValues = guess.developer ?? [];
  const answerValues = answer.developer ?? [];
  const direct = compareSets("developer", guessValues, answerValues, "count");
  if (direct.status !== "miss") return direct;
  const guessFamilies = normalizedValues(guess.developerFamilyIds ?? []);
  const answerFamilies = normalizedValues(answer.developerFamilyIds ?? []);
  const sameFamily = [...guessFamilies].some(
    (family) => answerFamilies.has(family)
  );
  return sameFamily ? {
    key: "developer",
    status: "partial",
    hint: "same_family",
    overlap: [],
    guessValue: guessValues
  } : direct;
}
function direction(guess, answer) {
  return answer > guess ? "higher" : "lower";
}
function compareNumeric(key, guess, answer) {
  if (key === "vndbVoteCount" || key === "bangumiVoteCount") {
    const thresholds = voteTierThresholds[key];
    const tier = (value) => thresholds.reduce(
      (result, threshold) => result + Number(value >= threshold),
      0
    );
    const guessTier = tier(guess);
    const answerTier = tier(answer);
    const status = guessTier === answerTier ? "exact" : Math.abs(answerTier - guessTier) === 1 ? "partial" : "miss";
    return {
      key,
      status,
      ...status === "exact" ? {} : { direction: direction(guessTier, answerTier) },
      basis: "tier",
      guessValue: guess
    };
  }
  if (guess === answer) return { key, status: "exact", guessValue: guess };
  const tolerance = key === "releaseYear" ? 5 : key === "vndbRating" || key === "bangumiRating" ? 1 : 0;
  return {
    key,
    status: Math.abs(answer - guess) <= tolerance ? "partial" : "miss",
    direction: direction(guess, answer),
    guessValue: guess
  };
}
function compareAnimeAdaptation(guess, answer) {
  if (guess === "announced")
    return {
      key: "animeAdaptation",
      status: "partial",
      guessValue: guess
    };
  if (guess === answer)
    return { key: "animeAdaptation", status: "exact", guessValue: guess };
  return {
    key: "animeAdaptation",
    status: "miss",
    guessValue: guess
  };
}
function compareTitle(guess, answer) {
  if (guess.id === answer.id) return "exact";
  const answerSeries = normalizedValues(answer.seriesIds ?? []);
  return (guess.seriesIds ?? []).some((id) => answerSeries.has(normalize(id))) ? "partial" : "miss";
}
function compareField(key, guess, answer) {
  const guessedValue = guess[key];
  const answerValue = answer[key];
  if (guessedValue == null || answerValue == null)
    return {
      key,
      status: "unknown",
      guessValue: guessedValue ?? null
    };
  if (key === "developer") return compareDeveloper(guess, answer);
  if (setKeys.has(key)) {
    const hintMode = key === "tags" ? "none" : key === "platforms" ? "more_only" : "count";
    return compareSets(
      key,
      guessedValue,
      answerValue,
      hintMode
    );
  }
  if (numericKeys.has(key)) {
    return compareNumeric(key, guessedValue, answerValue);
  }
  if (key === "playtime") {
    const guessedIndex = orderedPlaytime.indexOf(guessedValue);
    const answerIndex = orderedPlaytime.indexOf(answerValue);
    if (guessedIndex === answerIndex)
      return { key, status: "exact", guessValue: guessedValue };
    return {
      key,
      status: Math.abs(answerIndex - guessedIndex) === 1 ? "partial" : "miss",
      direction: direction(guessedIndex, answerIndex),
      guessValue: guessedValue
    };
  }
  if (key === "animeAdaptation") {
    return compareAnimeAdaptation(
      guessedValue,
      answerValue
    );
  }
  return {
    key,
    status: guessedValue === answerValue ? "exact" : "miss",
    guessValue: guessedValue
  };
}
function compareGuess(guess, answer, enabledKeys) {
  return enabledKeys.map((key) => compareField(key, guess, answer));
}
export {
  compareField,
  compareGuess,
  compareTitle,
  voteTierThresholds
};
