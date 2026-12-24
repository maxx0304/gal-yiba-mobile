export const demo = (id, patch = {}) => ({
  id, title: `Title ${id}`, displayTitle: `作品 ${id}`, originalTitle: `原名 ${id}`, aliases: [],
  developer: [`社 ${id}`], publisher: null, scenarioWriter: null, heroineHairColor: ['black'], releaseYear: 2004,
  playtime: 'long', vndbRating: 8, bangumiRating: 7.5, vndbVoteCount: 900, bangumiVoteCount: 1200,
  animeAdaptation: 'none', ageRating: 'all_ages', isOtome: false, platforms: ['PC'], languages: ['ja'],
  tags: ['校园'], tagDetails: [{ name: '校园', spoilerLevel: 0 }], seriesIds: [id], developerFamilyIds: null,
  provenance: {}, cover: null, coverLarge: null, summary: '', summaryLang: 'zh', ...patch,
});
