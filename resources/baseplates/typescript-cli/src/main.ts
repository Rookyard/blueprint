import { countWords } from './words.ts';

function report(text: string): string {
  return countWords(text)
    .slice(0, 3)
    .map(({ text, count }) => `${text.padEnd(12)} ${count}`)
    .join('\n');
}

const text = process.argv.slice(2).join(' ') || 'The boat, the tide and the boat';
console.log(report(text));
