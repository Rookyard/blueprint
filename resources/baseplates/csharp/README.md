# __title__

A command-line program that counts words. It needs the .NET 10 SDK.

- `dotnet run --project App` runs it. Add your own words after `--` to count those instead.
- `dotnet test App.Tests` runs the test. The first time, it also downloads the test tool.

`App/Words.cs` does the counting, `App/Program.cs` prints it.
