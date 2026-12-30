{
  description = "ioBroker.vzug development shell";

  # The NixOS stable branch. Dependabot updates flake.lock within this branch only:
  # moving to the next release is a deliberate edit here.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.11";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShellNoCC {
          packages = [
            # The minimum Node.js version of the adapter (engines in package.json).
            pkgs.nodejs_22
          ];
        };
      });
    };
}
