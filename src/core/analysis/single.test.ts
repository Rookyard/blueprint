import { describe, expect, it } from 'vitest';
import { readProject, wiresOf } from './testing';
import { touchedSymbols } from './touched';

const shelf = `<script setup lang="ts">
import { ref } from 'vue';
import TeaTin from './TeaTin.vue';
import { sortTeas } from './teas';
import { useTimer } from './useTimer';

const props = defineProps<{ teas: string[]; big?: boolean }>();
const chosen = ref('');
const timer = useTimer();
function choose(tea: string) {
  chosen.value = tea;
}
</script>

<template>
  <!-- <Hidden /> -->
  <ul :class="{ big }">
    <tea-tin v-for="tea in sortTeas(teas)" :key="tea" @pick="choose(tea)" />
    <button @click="timer.start">{{ chosen }}</button>
  </ul>
</template>

<style>
.a { color: red }
</style>
`;
const files = {
  'src/Shelf.vue': shelf,
  'src/TeaTin.vue': `<template><li @click="pour">{{ name }}</li></template>
<script>
import { log } from './teas';
export default {
  props: ['name'],
  data() { return { cups: 0, isHot: true }; },
  methods: {
    pour() { this.tell(); },
    tell() { log(); },
  },
};
</script>`,
  'src/teas.ts': 'export function sortTeas(t: string[]) { return t; }\nexport function log() {}',
  'src/useTimer.ts': 'export function useTimer() { return { start() {} }; }',
  'src/main.ts': "import Shelf from './Shelf.vue';\nmount(Shelf);\nfunction mount(x: unknown) { return x; }",
  'src/index.ts': "export { default as Shelf } from './Shelf.vue';",
  'src/app.ts': "import { Shelf } from './index';\nexport const app = () => Shelf;",
};

describe('Vue and Svelte files', () => {
  it('connects a Vue component, its script and its markup', async () => {
    expect(await wiresOf(files)).toEqual([
      'src/Shelf.vue#Shelf calls src/Shelf.vue#Shelf.choose',
      'src/Shelf.vue#Shelf calls src/teas.ts#sortTeas',
      'src/Shelf.vue#Shelf calls src/useTimer.ts#useTimer',
      'src/Shelf.vue#Shelf renders src/TeaTin.vue#TeaTin',
      'src/Shelf.vue#Shelf uses src/useTimer.ts#useTimer.start',
      'src/TeaTin.vue#TeaTin uses src/TeaTin.vue#TeaTin.methods.pour',
      'src/TeaTin.vue#TeaTin.methods.pour calls src/TeaTin.vue#TeaTin.methods.tell',
      'src/TeaTin.vue#TeaTin.methods.tell calls src/teas.ts#log',
      'src/app.ts#app uses src/Shelf.vue#Shelf',
      'src/main.ts calls src/main.ts#mount',
      'src/main.ts uses src/Shelf.vue#Shelf',
    ]);
  });
  it('keeps every place as it is in the file', async () => {
    const { service } = readProject(files);
    const graph = await service.get();
    expect(graph.files['src/Shelf.vue']).toMatchObject({
      language: 'typescript',
      lines: 26,
      problem: undefined,
    });
    expect(graph.files['src/TeaTin.vue']?.language).toBe('javascript');
    expect(graph.symbols['src/Shelf.vue#Shelf']).toMatchObject({
      kind: 'component',
      signature: 'Shelf({ teas, big })',
      params: [
        { name: 'teas', type: 'string[]', optional: false },
        { name: 'big', type: 'boolean', optional: true },
      ],
    });
    expect(graph.symbols['src/Shelf.vue#Shelf.choose']?.range.start).toEqual({ line: 10, column: 0 });
    expect(graph.wires['src/Shelf.vue#Shelf>src/TeaTin.vue#TeaTin>renders']?.sites).toEqual([
      { start: { line: 18, column: 5 }, end: { line: 18, column: 11 } },
    ]);
    expect(graph.wires['src/Shelf.vue#Shelf>src/Shelf.vue#Shelf.choose>calls']?.sites[0]?.start).toEqual({
      line: 18,
      column: 61,
    });
    expect(await service.symbolAt('src/Shelf.vue', 11, 4)).toBe('src/Shelf.vue#Shelf.choose');
    expect(await service.definition('src/Shelf.vue', 18, 7)).toEqual([
      { path: 'src/TeaTin.vue', range: { start: { line: 1, column: 0 }, end: { line: 1, column: 0 } } },
    ]);
    expect(await service.hover('src/main.ts', 2, 8)).toMatchObject({ symbolId: 'src/Shelf.vue#Shelf' });
    expect(await service.diagnostics('src/Shelf.vue')).toEqual([]);
    expect(await service.diagnostics('src/main.ts')).toEqual([]);
  });
  it('takes one apart', async () => {
    const { service } = readProject(files);
    expect((await service.parts('src/Shelf.vue#Shelf')).map((p) => `${p.kind}: ${p.label}`)).toEqual([
      'input: Take teas and big',
      'state: Remember chosen',
      'step: Use timer',
      'handler: Choose',
      'markup: Show a tea tin for each tea and a button with the chosen',
    ]);
    expect((await service.parts('src/TeaTin.vue#TeaTin')).map((p) => `${p.kind}: ${p.label}`)).toEqual([
      'input: Take name',
      'state: Remember cups and is hot',
      'member: Pour',
      'member: Tell',
      'markup: Show the name',
    ]);
  });
  it('reads components without setup, watchers and pieces with several statements', async () => {
    const more = {
      ...files,
      'src/Home.vue': `<template>
  <tea-tin v-if="ready && teas.length" @pick="load(); log()" :label="\`\${sortTeas(teas)}\`" />
</template>
<script lang="ts">
import { defineComponent } from 'vue';
import TeaTin from './TeaTin.vue';
import { log, sortTeas } from './teas';
export default defineComponent({
  components: { TeaTin },
  props: { title: { type: String, required: true } },
  computed: { short() { return this.title; } },
  watch: { title() { this.load(); } },
  mounted() { this.load(); },
  methods: { load() { return this.short; } },
});
</script>`,
      'src/router.ts': "export const routes = [{ component: () => import('./Home.vue') }];",
    };
    const wires = (await wiresOf(more)).filter((w) => w.includes('Home'));
    expect(wires).toEqual([
      'src/Home.vue#Home calls src/Home.vue#Home.methods.load',
      'src/Home.vue#Home calls src/teas.ts#log',
      'src/Home.vue#Home calls src/teas.ts#sortTeas',
      'src/Home.vue#Home renders src/TeaTin.vue#TeaTin',
      'src/Home.vue#Home uses src/TeaTin.vue#TeaTin',
      'src/Home.vue#Home.methods.load uses src/Home.vue#Home.computed.short',
      'src/Home.vue#Home.mounted calls src/Home.vue#Home.methods.load',
      'src/Home.vue#Home.watch.title calls src/Home.vue#Home.methods.load',
      'src/router.ts#routes uses src/Home.vue#Home',
    ]);
    const parts = await readProject(more).service.parts('src/Home.vue#Home');
    expect(parts.map((p) => p.label)).toEqual([
      'Take title',
      'Short',
      'When title changes',
      'When it appears',
      'Load',
      'Show the tea tin',
    ]);
  });
  it('says where a script is broken and follows it once it is whole', async () => {
    const { service, write } = readProject(files);
    await service.get();
    await write({ 'src/Shelf.vue': shelf.replace("const chosen = ref('');", "const chosen = ref('';") });
    let graph = await service.get();
    expect(graph.files['src/Shelf.vue']?.problem).toBe("Line 8: ')' expected.");
    expect(graph.wires['src/Shelf.vue#Shelf>src/TeaTin.vue#TeaTin>renders']).toBeDefined();
    await write({ 'src/Shelf.vue': shelf.replace('<tea-tin', '<other-tin') });
    graph = await service.get();
    expect(graph.files['src/Shelf.vue']?.problem).toBeUndefined();
    expect(graph.wires['src/Shelf.vue#Shelf>src/TeaTin.vue#TeaTin>renders']).toBeUndefined();
  });
  it('reads Svelte', async () => {
    expect(
      await wiresOf({
        'Shelf.svelte': `<script lang="ts">
  import Tin from './Tin.svelte';
  import { pour, sorted } from './teas';
  export let teas: string[] = [];
  const go = () => pour();
</script>
{#each sorted(teas) as tea (tea)}
  <Tin {tea} on:click={go} />
{:else}
  <p>None</p>
{/each}`,
        'Tin.svelte': '<script>\n  let { tea } = $props();\n</script>\n<li>{tea}</li>',
        'teas.ts': 'export const pour = () => {};\nexport const sorted = (t: string[]) => t;',
      }),
    ).toEqual([
      'Shelf.svelte#Shelf calls teas.ts#sorted',
      'Shelf.svelte#Shelf renders Tin.svelte#Tin',
      'Shelf.svelte#Shelf uses Shelf.svelte#Shelf.go',
      'Shelf.svelte#Shelf.go calls teas.ts#pour',
    ]);
  });
  it('notices what changed in the timeline', () => {
    const say = (after: string) => touchedSymbols('a.vue', shelf, after).map((t) => `${t.change} ${t.id}`);
    expect(say(shelf.replace('= tea;', "= tea || '';"))).toEqual(['changed a.vue#a.choose']);
    expect(say(shelf.replace('<ul ', '<ol '))).toEqual(['changed a.vue#a']);
  });
  it('gets through anything', async () => {
    for (const text of [
      '',
      '<script>',
      '<script>const a = {</script>',
      '<template>{{ a( }}</template>',
      '{#if',
      '<A :b="c;d" />',
    ]) {
      const { service } = readProject({ 'a.vue': text, 'b.svelte': text });
      const graph = await service.get();
      expect(Object.keys(graph.files)).toHaveLength(2);
      for (const id of Object.keys(graph.symbols)) await service.parts(id);
    }
  });

  describe('in a project where nobody has to import', () => {
    const files = {
      'nuxt.config.ts': 'export default {};',
      'app/composables/users.ts': `export const currentUser = make();\nfunction make() { return 1; }
export function useSignOut() {}`,
      'app/components/user/UserCard.vue': '<script setup lang="ts">\nconst who = currentUser;\n</script>',
      'app/components/nav/Item.vue': '<template><b /></template>',
      'app/pages/index.vue': `<script setup lang="ts">
const leave = useSignOut();
const state = { currentUser };
</script>
<template><UserCard /><LazyNavItem /><nav-item /></template>`,
      'server/api/me.ts': `export default () => answer(currentUser);`,
      'server/utils/answer.ts': 'export function answer(value: unknown) {}',
      'docs/nuxt.config.ts': 'export default {};',
      'docs/page.vue': '<template><UserCard /></template>',
    };
    it('finds components and composables by their names', async () => {
      expect(await wiresOf(files)).toEqual([
        'app/components/user/UserCard.vue#UserCard uses app/composables/users.ts#currentUser',
        'app/composables/users.ts#currentUser calls app/composables/users.ts#make',
        'app/pages/index.vue#pages calls app/composables/users.ts#useSignOut',
        'app/pages/index.vue#pages renders app/components/nav/Item.vue#Item',
        'app/pages/index.vue#pages renders app/components/user/UserCard.vue#UserCard',
        'app/pages/index.vue#pages uses app/composables/users.ts#currentUser',
        'server/api/me.ts#default calls server/utils/answer.ts#answer',
      ]);
    });
    it('keeps up when one of them is new, or gone', async () => {
      const { 'app/components/nav/Item.vue': item, ...rest } = files;
      const project = readProject(rest);
      expect((await project.wires()).join()).not.toContain('Item.vue');
      await project.write({ 'app/components/nav/Item.vue': item });
      expect(await project.wires()).toEqual(await wiresOf(files));
      await project.write({ 'app/composables/users.ts': 'export const currentUser = 1;' });
      expect((await project.wires()).join()).not.toContain('useSignOut');
      await project.write({ 'app/composables/users.ts': files['app/composables/users.ts'] });
      expect(await project.wires()).toEqual(await wiresOf(files));
    });
    it('leaves other projects alone', async () => {
      const { 'nuxt.config.ts': _, ...plain } = files;
      expect((await wiresOf(plain)).join()).not.toMatch(/renders|useSignOut|answer/);
    });
  });
  it('knows where `$lib` is, also in an app that was never started', async () => {
    const wires = await wiresOf({
      'shop/package.json': '{ "name": "shop" }',
      'shop/src/lib/index.js': `export { get } from './api.js';`,
      'shop/src/lib/api.js': 'export function get() {}\nexport function put() {}',
      'shop/src/lib/Tin.svelte': '<b>tin</b>',
      'shop/src/routes/+page.svelte': `<script>
import Tin from '$lib/Tin.svelte';
import { get } from '$lib';
get();
</script>
<Tin />`,
      'shop/src/routes/+page.server.js': `import * as api from '$lib/api.js';\nexport function load() { return api.put(); }`,
    });
    expect(wires).toEqual([
      'shop/src/routes/+page.server.js#load calls shop/src/lib/api.js#put',
      'shop/src/routes/+page.svelte#+page calls shop/src/lib/api.js#get',
      'shop/src/routes/+page.svelte#+page renders shop/src/lib/Tin.svelte#Tin',
    ]);
  });
});
