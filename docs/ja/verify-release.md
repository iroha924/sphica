# リリースを自分で確かめる

[English](../../SECURITY.md#checking-a-release) | 日本語

## どう作られているか

リリースは、CI が通った PR の head に打った tag から GitHub Actions がビルドします。
メンテナーが GitHub でリリースの環境を承認してから公開し、npm へはトークンを置かない trusted publishing で届けます。
[npm のページ](https://www.npmjs.com/package/sphica#provenance)から、ビルドしたワークフローとコミットを辿れます。

## 署名と来歴を確かめる

空のディレクトリで流してください。

```bash
npm init -y && npm install sphica && npm audit signatures
```

npm のレジストリの署名と、Sigstore で署名された来歴の証明を検証します。鍵を取りに行く必要はありません。

## SBOM の証明を確かめる

SBOM は、パッケージにバンドルした依存の一覧です。`npm pack sphica@<バージョン>` で取った tarball について、次のコマンドで確かめられます。

```bash
gh attestation verify sphica-<バージョン>.tgz --repo iroha924/sphica --predicate-type https://cyclonedx.org/bom
```

## 依存の更新

CI で使う GitHub Actions は Dependabot が毎週、パッケージにバンドルした npm の依存は Renovate が毎月、PR にします。
