import { describe, expect, it } from 'vitest';
import { builtInAssets } from './assets';
import { readJava } from './java/read';
import { scanJava } from './java/scan';
import { boxesOf, readProject, wiresOf } from './testing';
import { Lines } from './text';
import { touchedSymbols } from './touched';
import { loadTree } from './load';

const files = {
  'src/main/java/shop/App.java': `package shop;

import java.util.List;
import shop.store.*;
import shop.tea.Tea;
import static shop.tea.Names.title;

/** Where it <b>starts</b>. Then it goes on. */
public class App extends Base {
    private final Store store = new FileStore("teas.txt");

    public App() {
        super(3);
    }

    public static void main(String[] args) throws Exception {
        var app = new App();
        app.run(args.length);
    }

    void run(int times) {
        for (Tea tea : store.all()) {
            tea.pour().pour();
        }
        store.all().stream().filter(tea -> tea.isStrong()).forEach(Tea::pour);
        store.all().forEach(tea -> { say(tea.name()); });
        say(1);
        say("one", "two");
        started();
        Runnable later = new Runnable() {
            @Override public void run() { say("later"); close(); }
            void close() {}
        };
    }

    void say(String text) { System.out.println(title(text)); }
    void say(int number) {}
    void say(String... all) {}
}
`,
  'src/main/java/shop/Base.java': `package shop;
abstract class Base {
    protected Base(int size) {}
    void started() { stopped(); }
    abstract void run(int times);
    void stopped() {}
}`,
  'src/main/java/shop/tea/Tea.java': `package shop.tea;
public record Tea(String name, int minutes) {
    enum Strength { MILD, STRONG }
    public Tea pour() { return this; }
    public boolean isStrong() { return strength() == Strength.STRONG; }
    private Strength strength() { return minutes > 3 ? Strength.STRONG : Strength.MILD; }
}`,
  'src/main/java/shop/tea/Names.java': `package shop.tea;
public final class Names {
    public static String title(String text) { return text; }
}`,
  'src/main/java/shop/store/Store.java': `package shop.store;
import java.util.List;
import shop.tea.Tea;
public interface Store {
    List<Tea> all();
    default boolean isEmpty() { return all().size() == 0; }
}`,
  'src/main/java/shop/store/FileStore.java': `package shop.store;
import java.util.*;
import shop.tea.Tea;
public class FileStore implements Store {
    private final Map<String, List<Tea>> known = new HashMap<>();
    public FileStore(String path) {}
    @Override public List<Tea> all() {
        known.values().forEach(teas -> teas.get(0).pour());
        for (Map.Entry<String, List<Tea>> entry : known.entrySet()) entry.getValue().get(0).isStrong();
        return new ArrayList<>();
    }
}`,
};
const short = (text: string) => text.replace(/src\/main\/java\/shop\/(\w+\/)?/g, '');

describe('Java', () => {
  it('finds boxes', async () => {
    expect(
      (
        await boxesOf({
          'Tea.java': files['src/main/java/shop/tea/Tea.java'],
          'Store.java': files['src/main/java/shop/store/Store.java'],
        })
      ).sort(),
    ).toEqual([
      'class Tea.java#Tea',
      'class Tea.java#Tea.Strength',
      'method Store.java#Store.isEmpty',
      'method Tea.java#Tea.isStrong',
      'method Tea.java#Tea.pour',
      'method Tea.java#Tea.strength',
      'type Store.java#Store',
    ]);
    const graph = await readProject(files).service.get();
    expect(graph.symbols['src/main/java/shop/App.java#App']).toMatchObject({
      doc: 'Where it starts.',
      signature: 'class App',
      exported: true,
    });
    expect(graph.symbols['src/main/java/shop/App.java#App.main']).toMatchObject({
      signature: 'main(String[] args): void',
      parentId: 'src/main/java/shop/App.java#App',
      params: [{ name: 'args', type: 'String[]', optional: false }],
    });
    expect(graph.files['src/main/java/shop/App.java']).toMatchObject({
      packages: ['java.util'],
      problem: undefined,
    });
  });
  it('follows calls by type', async () => {
    expect((await wiresOf(files)).map(short)).toEqual([
      'App.java#App creates FileStore.java#FileStore',
      'App.java#App extends Base.java#Base',
      'App.java#App.constructor calls Base.java#Base.constructor',
      'App.java#App.main calls App.java#App.run',
      'App.java#App.main creates App.java#App',
      'App.java#App.run calls App.java#App.say',
      'App.java#App.run calls App.java#App.say~2',
      'App.java#App.run calls App.java#App.say~3',
      'App.java#App.run calls Base.java#Base.started',
      'App.java#App.run calls FileStore.java#FileStore.all ?',
      'App.java#App.run calls Tea.java#Tea.isStrong',
      'App.java#App.run calls Tea.java#Tea.pour',
      'App.java#App.run uses Tea.java#Tea.pour',
      'App.java#App.say calls Names.java#Names.title',
      'Base.java#Base.started calls Base.java#Base.stopped',
      'FileStore.java#FileStore extends Store.java#Store',
      'FileStore.java#FileStore.all calls Tea.java#Tea.isStrong',
      'FileStore.java#FileStore.all calls Tea.java#Tea.pour',
      'Store.java#Store.isEmpty calls FileStore.java#FileStore.all ?',
      'Tea.java#Tea.isStrong calls Tea.java#Tea.strength',
      'Tea.java#Tea.isStrong uses Tea.java#Tea.Strength',
      'Tea.java#Tea.strength uses Tea.java#Tea.Strength',
    ]);
  });
  it('takes methods and classes apart', async () => {
    const { service } = readProject({
      'Shelf.java': `public class Shelf {
    private final Map<String, Tea> teas = new HashMap<>();
    enum Size { SMALL, BIG }

    /** Loads the teas. */
    public List<Tea> load(Path path, String wanted) throws IOException {
        if (path == null) {
            throw new IllegalArgumentException("a path is needed");
        }
        List<Tea> found = new ArrayList<>();
        try (Reader reader = open(path)) {
            for (Tea tea : read(reader)) {
                if (wanted.equals(tea.getName())) continue;
                found.add(tea);
                tea.setAge(0);
            }
        } catch (IOException e) {
            LOG.error("no teas", e);
            return List.of();
        }
        switch (found.size()) {
            case 0 -> report();
            default -> sort(found);
        }
        return found;
    }
}`,
    });
    const labels = async (id: string) => (await service.parts(id)).map((p) => `${p.kind}: ${p.label}`);
    expect(await labels('Shelf.java#Shelf')).toEqual([
      'state: Remember teas',
      'member: Size',
      'member: Loads the teas',
    ]);
    expect(await labels('Shelf.java#Shelf.Size')).toEqual(['state: Choose from small and big']);
    expect(await labels('Shelf.java#Shelf.load')).toEqual([
      'input: Take path and wanted',
      'error: Stop with an error if path is missing',
      'step: Start with no found',
      'step: Open the path as reader',
      'loop: For each tea',
      'error: If that fails, log an error',
      'choice: Choose by the number of found',
      'output: Give back found',
    ]);
  });
  it('finds what a change touched, without a parser', () => {
    const text = files['src/main/java/shop/App.java'];
    const say = (after: string) =>
      touchedSymbols('App.java', text, after).map((t) => `${t.change} ${t.name}`);
    expect(say(text.replace('say(1)', 'say(2)'))).toEqual(['changed App.run']);
    expect(say(text.replace('super(3)', 'super(4)'))).toEqual(['changed App.constructor']);
    expect(say(text.replace('new FileStore("teas.txt")', 'null'))).toEqual(['changed App']);
    expect(say(text.replace(/\n {4}/g, '\n\t'))).toEqual([]);
  });
  it('finds the same boxes as the parser', async () => {
    const parse = await loadTree('java', builtInAssets);
    const text = `package a;
@Deprecated(since = "{") public abstract class Shelf<T extends Tea> extends Base<T> implements Keeper {
  @Guarded("this") private int[] sizes = {1, 2}, more[];
  static { init(); }
  enum Size { SMALL(1) { void x() {} }, BIG; Size() {} Size(int n) {} int n() { return 1; } }
  record Pair(String a) { Pair { check(a); } static Pair of() { return null; } }
  interface Inner { int X = 1; void go(int x); default void stop() { go(1); } static Inner of() { return null; } }
  public Shelf() { this("}"); }
  @Override public <R> R add(final @Nullable T tea, int[] n) throws IOException { return null; } // }
  abstract void nothing();
  Runnable later = () -> { run(); };
  private static final Map<String, List<T>> map(int a) { return null; }
}
@interface Note { String value() default ""; }
`;
    const { symbols } = readJava('A.java', parse(text));
    const lines = new Lines(text);
    const mine = symbols.map((s) => `${s.id} ${lines.offset(s.range.start)} ${lines.offset(s.range.end)}`);
    expect(symbols).toHaveLength(16);
    expect(
      scanJava(text)
        .map((b) => `A.java#${b.own} ${b.start} ${b.end}`)
        .sort(),
    ).toEqual(mine.sort());
  });
  it('gets through anything', async () => {
    for (const text of [
      '',
      'class',
      'class A {',
      'class A { void a( { a(). } }',
      'enum A { B(',
      '"""',
      'class A { void a() { of(1); collect(); } }',
    ]) {
      const { service } = readProject({ 'A.java': text });
      const graph = await service.get();
      expect(graph.files['A.java']).toBeDefined();
      for (const id of Object.keys(graph.symbols)) await service.parts(id);
      expect(touchedSymbols('A.java', '', text)).toBeInstanceOf(Array);
    }
  });
});
