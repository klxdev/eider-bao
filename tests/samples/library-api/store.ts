import { EventEmitter } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';

export interface Book { id: number; title: string; author: string; year: number; lentTo?: string }
interface Changes { change: [event: { type: 'added' | 'lent' | 'returned'; book: Book }] }

export class Conflict extends Error {}

/** The books, with every change announced to whoever listens. */
export class Library extends EventEmitter<Changes> {
  #books = new Map<number, Book>();
  #next = 1;

  add(book: Omit<Book, 'id'>): Book {
    const added = { id: this.#next++, ...book };
    this.#books.set(added.id, added);
    this.emit('change', { type: 'added', book: added });
    return added;
  }
  get(id: number): Book | undefined { return this.#books.get(id); }
  *search({ q = '', author }: { q?: string; author?: string }): Generator<Book> {
    const words = q.toLowerCase();
    for (const book of this.#books.values()) {
      if (book.title.toLowerCase().includes(words) && (!author || book.author === author)) yield book;
    }
  }
  lend(id: number, reader: string): Book | undefined {
    const book = this.#books.get(id);
    if (!book) return undefined;
    if (book.lentTo) throw new Conflict(`"${book.title}" is lent to ${book.lentTo}`);
    book.lentTo = reader;
    this.emit('change', { type: 'lent', book });
    return book;
  }
  giveBack(id: number): Book | undefined {
    const book = this.#books.get(id);
    if (book?.lentTo) {
      delete book.lentTo;
      this.emit('change', { type: 'returned', book });
    }
    return book;
  }

  /** One JSON object per line, compressed. */
  async save(file: string): Promise<void> {
    const books = this.#books;
    await pipeline(function* () { for (const book of books.values()) yield `${JSON.stringify(book)}\n`; }, createGzip(), createWriteStream(file));
  }
  static async load(file: string): Promise<Library> {
    const library = new Library();
    for await (const line of createInterface({ input: createReadStream(file).pipe(createGunzip()) })) {
      const book = JSON.parse(line) as Book;
      library.#books.set(book.id, book);
      library.#next = Math.max(library.#next, book.id + 1);
    }
    return library;
  }
}
