// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined);

const texts = (value: unknown): string[] | undefined => {
  const listed = (Array.isArray(value) ? value : []).filter((entry) => text(entry));
  return listed.length ? listed : undefined;
};

export function versionFields(stream: any): Record<string, string | string[] | undefined> {
  const data = stream?.streamData;
  const file = data?.parsedFile;
  return {
    filename: text(data?.filename) ?? text(stream?.behaviorHints?.filename),
    folderName: text(data?.folderName),
    addon: text(data?.addon),
    indexer: text(data?.indexer),
    service: text(data?.service?.id),
    resolution: text(file?.resolution),
    quality: text(file?.quality),
    encode: text(file?.encode),
    releaseGroup: text(file?.releaseGroup),
    visualTags: texts(file?.visualTags),
    audioTags: texts(file?.audioTags),
    audioChannels: texts(file?.audioChannels),
    languages: texts(file?.languages),
    editions: texts(file?.editions),
    seMatched: text(data?.streamExpressionMatched?.name),
    rseMatched: texts(data?.rankedStreamExpressionsMatched),
    regexMatched: text(data?.regexMatched?.name),
    rankedRegexMatched: texts(data?.rankedRegexesMatched),
    seadex: data?.seadex?.isBest ? 'best' : data?.seadex?.isSeadex ? 'alt' : undefined,
  };
}
