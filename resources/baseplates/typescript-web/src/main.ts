import { countWords, type Word } from './words';

const text = document.querySelector<HTMLTextAreaElement>('#text')!;
const list = document.querySelector<HTMLOListElement>('#words')!;

function line({ text, count }: Word): HTMLLIElement {
  const item = document.createElement('li');
  item.textContent = `${text}: ${count}`;
  return item;
}

function show() {
  list.replaceChildren(...countWords(text.value).slice(0, 5).map(line));
}

text.addEventListener('input', show);
show();
