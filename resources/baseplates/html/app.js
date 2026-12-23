const text = document.querySelector('#text');
const list = document.querySelector('#words');

function line({ text, count }) {
  const item = document.createElement('li');
  item.textContent = `${text}: ${count}`;
  return item;
}

function show() {
  list.replaceChildren(...countWords(text.value).slice(0, 5).map(line));
}

text.addEventListener('input', show);
show();
