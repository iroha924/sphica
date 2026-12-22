# リリースを自分で確かめる

[English](../../SECURITY.md#checking-a-release) | 日本語

## どう作られているか

リリースは、CI が通った PR の head に打った tag から GitHub Actions がビルドします。
メンテナーが GitHub でリリースの環境を承認してから公開します。公開のための秘密の値は、どこにも置いていません。

利用者に入るのは、タグ `plugin-v<バージョン>` にあるファイルです。同じファイルを `sphica-<バージョン>.tgz` として `v<バージョン>` の [GitHub Release](https://github.com/iroha924/sphica/releases) に添付し、署名しています。

## 署名と来歴を確かめる

最新のリリースを確かめます。GitHub CLI（`gh`）を使い、空のディレクトリで流してください。

```bash
gh release download --repo iroha924/sphica --pattern "sphica-*.tgz"
gh attestation verify sphica-*.tgz --repo iroha924/sphica
```

どのワークフローが、どのコミットからビルドしたかが表示されます。署名は Sigstore で行うので、鍵を取りに行く必要はありません。

## SBOM の証明を確かめる

SBOM は、plugin にバンドルした依存の一覧です。別の証明が付いています。

```bash
gh attestation verify sphica-*.tgz --repo iroha924/sphica --predicate-type https://cyclonedx.org/bom
```

## タグの中身が同じか確かめる

入れたタグのファイルと、添付された tarball を比べます。`<バージョン>` はリリースのバージョンに置き換えてください。

```bash
git clone --quiet --depth 1 --branch plugin-v<バージョン> https://github.com/iroha924/sphica.git tag
tar xzf sphica-<バージョン>.tgz
diff -r tag/plugin package && echo same
```

0.6.78 までのリリースは npm で配っていたので、`plugin-v` のタグはありません。

## 依存の更新

CI で使う GitHub Actions は Dependabot が毎週、plugin にバンドルした npm の依存は Renovate が毎月、PR にします。
