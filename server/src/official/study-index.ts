import type { StudyGuide } from '../db-schema.ts';
import frontend from './study/frontend.ts';
import java from './study/java.ts';
import python from './study/python.ts';
import testing from './study/testing.ts';
import data from './study/data.ts';
import architecture from './study/architecture.ts';
import hr from './study/hr.ts';
import product from './study/product.ts';
import graduation from './study/graduation.ts';
import web from './study/web.ts';

interface StudyBook {
  sources: Readonly<Record<string, readonly [title: string, url: string]>>;
  entries: Readonly<Record<string, readonly [source: string, answer: string, explanation: string]>>;
}

// The suffix is the question's permanent difficulty and slot, independent of display order.
const books: Record<string, StudyBook> = {
  'official-01-frontend': frontend,
  'official-02-java': java,
  'official-03-python': python,
  'official-04-testing': testing,
  'official-05-data': data,
  'official-06-architecture': architecture,
  'official-07-hr': hr,
  'official-08-product': product,
  'official-09-graduation': graduation,
  'official-10-web': web,
};

export function studyFor(bankId: string, slot: string): StudyGuide {
  const book = books[bankId];
  const entry = book?.entries[slot];
  const source = entry && book.sources[entry[0]];
  if (!entry || !source || !source[0].trim() || !entry[1].trim() || !entry[2].trim()) {
    throw new Error(`Missing study content for ${bankId}-${slot}`);
  }
  const [title, url] = source;
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error(`Invalid reference for ${bankId}-${slot}`);
  }
  return { answer: entry[1], explanation: entry[2], source: { title, url } };
}
