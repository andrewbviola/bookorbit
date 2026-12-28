import { describe, expect, it } from 'vitest';
import { groupChaptersIntoVolumes, parseChapterVolume, planVolumeAdditions } from './manga-volumes';
import type { SuwayomiChapter } from './suwayomi.types';

function ch(id: number, name: string, number = id): SuwayomiChapter {
  return { id, name, number, scanlator: null, sourceOrder: id, pageCount: 0 };
}

describe('parseChapterVolume', () => {
  it('extracts volume numbers from common manga chapter naming patterns', () => {
    expect(parseChapterVolume('Vol. 1 Ch. 1: Dawn')).toBe('1');
    expect(parseChapterVolume('Volume 02 Chapter 15')).toBe('2');
    expect(parseChapterVolume('Vol.003 Ch.20')).toBe('3');
    expect(parseChapterVolume('Vol 0 - Prologue')).toBe('0');
    expect(parseChapterVolume('Tome 4 - Chapitre 32')).toBe('4');
    expect(parseChapterVolume('Band 5 Kapitel 40')).toBe('5');
    expect(parseChapterVolume('v06 c050')).toBe('6');
    expect(parseChapterVolume('v2.5 Ch. 18')).toBe('2.5');
  });

  it('ignores version suffixes and plain chapter titles', () => {
    expect(parseChapterVolume('Chapter 12')).toBeNull();
    expect(parseChapterVolume('Ch. 5 v2')).toBeNull();
    expect(parseChapterVolume('Episode 10: Love 2')).toBeNull();
    expect(parseChapterVolume('Part 1')).toBeNull();
  });
});

describe('groupChaptersIntoVolumes', () => {
  it('groups by parsed volume numbers when present and chunks trailing uncollected chapters', () => {
    const chapters = [
      ch(1, 'Vol. 1 Ch. 1'),
      ch(2, 'Vol. 1 Ch. 2'),
      ch(3, 'Vol. 2 Ch. 3'),
      ch(4, 'Vol. 2 Ch. 4'),
      ch(5, 'Ch. 5'),
      ch(6, 'Ch. 6'),
      ch(7, 'Ch. 7'),
    ];

    const volumes = groupChaptersIntoVolumes('Sky Island', chapters, 2);

    expect(volumes).toEqual([
      { volumeIndex: 1, seriesIndex: '1', volumeLabel: 'Vol. 1', bookTitle: 'Sky Island - Vol. 1', chapters: [chapters[0], chapters[1]] },
      { volumeIndex: 2, seriesIndex: '2', volumeLabel: 'Vol. 2', bookTitle: 'Sky Island - Vol. 2', chapters: [chapters[2], chapters[3]] },
      { volumeIndex: 3, seriesIndex: '3', volumeLabel: 'Vol. 3', bookTitle: 'Sky Island - Vol. 3', chapters: [chapters[4], chapters[5]] },
      { volumeIndex: 4, seriesIndex: '4', volumeLabel: 'Vol. 4', bookTitle: 'Sky Island - Vol. 4', chapters: [chapters[6]] },
    ]);
  });

  it('falls back to fixed-size chunks when no volume numbers are present', () => {
    const chapters = [ch(1, 'Part 1'), ch(2, 'Part 2'), ch(3, 'Part 3'), ch(4, 'Part 4'), ch(5, 'Part 5')];

    const volumes = groupChaptersIntoVolumes('Moon', chapters, 2);

    expect(volumes.map((v) => ({ index: v.volumeIndex, label: v.volumeLabel, ids: v.chapters.map((c) => c.id) }))).toEqual([
      { index: 1, label: 'Vol. 1', ids: [1, 2] },
      { index: 2, label: 'Vol. 2', ids: [3, 4] },
      { index: 3, label: 'Vol. 3', ids: [5] },
    ]);
  });
});

describe('planVolumeAdditions', () => {
  it('fills an under-full trailing chunk before opening a new volume and preserves earlier volumes', () => {
    const existing = [
      { bookId: 10, fileId: 100, volumeIndex: 1, volumeLabel: 'Vol. 1', seriesIndex: '1', chapterCount: 2 },
      { bookId: 11, fileId: 101, volumeIndex: 2, volumeLabel: 'Vol. 2', seriesIndex: '2', chapterCount: 1 },
    ];
    const additions = [ch(4, 'Part 4'), ch(5, 'Part 5'), ch(6, 'Part 6')];

    const plan = planVolumeAdditions(existing, additions, 'Moon', 2);

    expect(plan.appendTo.get(10)).toBeUndefined();
    expect(plan.appendTo.get(11)?.map((c) => c.id)).toEqual([4]);
    expect(plan.newVolumes).toEqual([
      {
        volumeIndex: 3,
        seriesIndex: '3',
        volumeLabel: 'Vol. 3',
        bookTitle: 'Moon - Vol. 3',
        chapters: [additions[1], additions[2]],
      },
    ]);
  });

  it('routes newly labeled chapters to a matching existing volume or creates a new labeled volume', () => {
    const existing = [
      { bookId: 10, fileId: 100, volumeIndex: 1, volumeLabel: 'Vol. 1', seriesIndex: '1', chapterCount: 3 },
      { bookId: 11, fileId: 101, volumeIndex: 2, volumeLabel: 'Vol. 2', seriesIndex: '2', chapterCount: 3 },
    ];
    const additions = [ch(7, 'Vol. 2 Ch. 7 (Extra)'), ch(8, 'Vol. 3 Ch. 8')];

    const plan = planVolumeAdditions(existing, additions, 'Sky', 10);

    expect(plan.appendTo.get(11)?.map((c) => c.id)).toEqual([7]);
    expect(plan.newVolumes).toEqual([
      {
        volumeIndex: 3,
        seriesIndex: '3',
        volumeLabel: 'Vol. 3',
        bookTitle: 'Sky - Vol. 3',
        chapters: [additions[1]],
      },
    ]);
  });
});
