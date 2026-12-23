// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "__kebab__",
    targets: [
        .target(name: "Words"),
        .executableTarget(name: "App", dependencies: ["Words"]),
        .testTarget(name: "WordsTests", dependencies: ["Words"]),
    ]
)
