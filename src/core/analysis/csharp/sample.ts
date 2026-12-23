import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'Shop.csproj': '<Project Sdk="Microsoft.NET.Sdk" />\n',
    'Program.cs': `using Shop.Teas;

var shelf = new Shelf();
shelf.Add(new Tin("Sencha", 3));
Console.WriteLine(shelf.Total);
`,
    'Teas/Shelf.cs': `using System.Collections.Generic;
using System.Linq;

namespace Shop.Teas;

/// <summary>
/// Where the teas stand. There can be many.
/// </summary>
public class Shelf
{
    private readonly List<Tin> _tins = new();

    /// <summary>Puts one more on it.</summary>
    /// <param name="tin">What to put there.</param>
    public void Add(Tin tin)
    {
        if (tin == null)
        {
            return;
        }
        _tins.Add(tin);
    }

    public int Total => _tins.Sum(tin => tin.Cups());
}

public record Tin(string Name, int Grams)
{
    public int Cups() => Grams / 2;
}
`,
  },
  boxes: {
    'Teas/Shelf.cs#Shelf': { kind: 'class', doc: 'Where the teas stand.', exported: true },
    'Teas/Shelf.cs#Shelf.Add': {
      kind: 'method',
      name: 'Add',
      doc: 'Puts one more on it.',
      parentId: 'Teas/Shelf.cs#Shelf',
      params: [{ name: 'tin', type: 'Tin' }],
      signature: 'public void Add(Tin tin)',
    },
    'Teas/Shelf.cs#Shelf.Total': { kind: 'method', returns: 'int' },
    'Teas/Shelf.cs#Tin': { kind: 'class', signature: 'public record Tin(string Name, int Grams)' },
    'Teas/Shelf.cs#Tin.Cups': { kind: 'method', returns: 'int' },
  },
  wires: [
    'Program.cs calls Teas/Shelf.cs#Shelf.Add',
    'Program.cs creates Teas/Shelf.cs#Shelf',
    'Program.cs creates Teas/Shelf.cs#Tin',
    'Program.cs uses Teas/Shelf.cs#Shelf.Total',
    'Teas/Shelf.cs#Shelf.Total calls Teas/Shelf.cs#Tin.Cups',
  ],
  edit: { path: 'Teas/Shelf.cs', from: 'tin == null', to: 'tin is null', touched: ['Shelf.Add'] },
  half: { path: 'Teas/Shelf.cs', from: 'if (tin == null)', to: 'if (tin == (' },
  parts: {
    id: 'Teas/Shelf.cs#Shelf.Add',
    are: ['input: Take tin', 'check: Stop if tin is missing', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `Part${i % 40}/Thing${i}.cs`,
    text: `using System;
${others.map((n) => `using Shop.Part${n % 40}.Set${n % 7};`).join('\n')}

namespace Shop.Part${i % 40}.Set${i % 7};

/// <summary>Thing number ${i}.</summary>
public class Thing${i}
{
    private int _count;
    public string Name { get; set; } = "a";
    public int Twice => _count * 2;
    public int Grow(int by) { _count += by; return Check(); }
    private int Check() => _count;
    public static Thing${i} Make(int count)
    {
        var own = new Thing${i}();
        ${others.map((n) => `var t${n} = Thing${n}.Make(count + 1);\n        own.Grow(t${n}.Twice);`).join('\n        ')}
        return own;
    }
}
`,
  }),
};
