// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "ModelCatalog",
    products: [
        .library(name: "ModelCatalog", targets: ["ModelCatalog"]),
        .library(name: "ModelCatalogTypes", targets: ["ModelCatalogTypes"])
    ],
    targets: [
        .target(name: "ModelCatalogTypes"),
        .target(name: "ModelCatalog", dependencies: ["ModelCatalogTypes"],
                resources: [.copy("ModelCatalog.json")]),
        .testTarget(name: "ModelCatalogTests", dependencies: ["ModelCatalog", "ModelCatalogTypes"],
                    path: "tests/ModelCatalogTests")
    ]
)
