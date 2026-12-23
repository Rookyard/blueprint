# __title__

A command-line program that counts words. It needs the .NET 10 SDK.

- `dotnet run --project App` runs it. Words you add behind `--` are counted.
- `dotnet test App.Tests` fetches the test tool, once, and runs the test.

`App/Words.cs` does the counting, `App/Program.cs` prints it.
