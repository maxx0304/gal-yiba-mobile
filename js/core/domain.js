const comparisonKeys = [
  "developer",
  "publisher",
  "scenarioWriter",
  "artist",
  "heroineHairColor",
  "releaseYear",
  "playtime",
  "vndbRating",
  "bangumiRating",
  "vndbVoteCount",
  "bangumiVoteCount",
  "animeAdaptation",
  "ageRating",
  "platforms",
  "languages",
  "tags"
];
const defaultComparisonKeys = [
  "developer",
  "heroineHairColor",
  "vndbRating",
  "bangumiRating",
  "vndbVoteCount",
  "bangumiVoteCount",
  "releaseYear",
  "playtime",
  "animeAdaptation",
  "ageRating",
  "platforms",
  "tags"
];
const defaultGameRules = {
  version: 1,
  mode: "race",
  maxGuesses: 10,
  roundTimeSeconds: 300,
  bestOf: 1,
  replayTiedRounds: false,
  comparisonKeys: [...defaultComparisonKeys],
  pool: {
    includeTags: [],
    excludeTags: [],
    tagMode: "all",
    allAgesOnly: false,
    includeOtome: false,
    includeChina: false,
    includeWest: false,
    maxTagSpoilerLevel: 0,
    fameTier: "veteran"
  }
};
export {
  comparisonKeys,
  defaultComparisonKeys,
  defaultGameRules
};
