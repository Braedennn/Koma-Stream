import { gql } from './anilist.js';

// The trailer rides along with every card: it is what a hovered card plays,
// and it is a couple of dozen bytes per title next to the cover art.
export const CARD = `id idMal title{romaji english native} coverImage{extraLarge large medium color} bannerImage
  format episodes averageScore popularity season seasonYear status description(asHtml:false)
  genres studios(isMain:true){nodes{name}} nextAiringEpisode{episode airingAt} trailer{id site}`;
export const MINI = `id title{romaji english native} coverImage{large medium color} format episodes averageScore seasonYear trailer{id site}`;

/** Everything Koma asks about one show. The page and the player share this one query:
 *  AniList allows 30 requests a minute, and an answer the page already has costs none. */
export function showData(id) {
  return gql(`query($id:Int){Media(id:$id,type:ANIME){${CARD} idMal siteUrl status duration source favourites synonyms
    startDate{year month day} endDate{year month day}
    externalLinks{site url type color} streamingEpisodes{title thumbnail url site}
    rankings{rank type allTime context} tags{name rank isMediaSpoiler isAdult}
    relations{edges{relationType(version:2) node{id idMal type format status episodes title{romaji english} coverImage{medium color} trailer{id site}}}}
    characters(perPage:12,sort:[ROLE,RELEVANCE]){edges{role node{id name{full} image{medium}} voiceActors(language:JAPANESE){name{full} image{medium}}}}
    recommendations(perPage:12,sort:RATING_DESC){nodes{mediaRecommendation{${MINI}}}}}}`, { id }, 900);
}
