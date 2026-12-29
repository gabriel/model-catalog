// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "ModelCatalog",
    platforms: [.macOS(.v13), .iOS(.v16)],
    products: [
        .library(name: "ModelCatalog", targets: ["ModelCatalog"]),
        .library(name: "ModelCatalogUpdates", targets: ["ModelCatalogUpdates"]),
        .library(name: "ModelCatalogTypes", targets: ["ModelCatalogTypes"])
    ],
    targets: [
        .target(name: "ModelCatalogTypes"),
        .target(name: "ModelCatalogUpdates", resources: [.copy("catalog-key.bin")]),
        .target(name: "ModelCatalog", dependencies: ["ModelCatalogTypes"],
                resources: [.copy("catalog-v2.sqlite"), .copy("v1.sql")]),
        .testTarget(name: "ModelCatalogTests", dependencies: ["ModelCatalog", "ModelCatalogTypes", "ModelCatalogUpdates"],
                    path: "tests/ModelCatalogTests")
    ]
)
