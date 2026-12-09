#!/usr/bin/env bash
# Epsilon-Prism(https://github.com/KoutaChan/Epsilon)のレビュアーを手元で動かす準備。
# engines/epsilon/ の下だけに置く(システムには何も入れない)。もう一度走らせると、済んだ所は飛ばす。
# ビルドに GitHub のトークン(read:packages)が要るので、自分の端末で実行する: bash scripts/setup-epsilon.sh
#   jdk/     JDK 21(Temurin)
#   src/     Epsilon のソース(下の EPSILON_REF に固定)
#   models/  配布されている重み
set -euo pipefail

EPSILON_REF="${EPSILON_REF:-107d297}"
MODEL_TAG="${MODEL_TAG:-epsilon-prism-v760}"
MODEL_ZIP="${MODEL_ZIP:-epsilon-prism-v760.zip}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$ROOT/engines/epsilon"
mkdir -p "$DIR/models"
cd "$DIR"

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) JDK_OS=mac; JDK_ARCH=aarch64 ;;
  Darwin-x86_64) JDK_OS=mac; JDK_ARCH=x64 ;;
  Linux-x86_64) JDK_OS=linux; JDK_ARCH=x64 ;;
  Linux-aarch64) JDK_OS=linux; JDK_ARCH=aarch64 ;;
  *) echo "対応していない環境です: $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac

if [ ! -d jdk ]; then
  echo "== JDK 21 を取得"
  curl -fsSL -o jdk.tar.gz "https://api.adoptium.net/v3/binary/latest/21/ga/$JDK_OS/$JDK_ARCH/jdk/hotspot/normal/eclipse"
  mkdir jdk.tmp && tar -xzf jdk.tar.gz -C jdk.tmp --strip-components 1 && rm jdk.tar.gz
  mv jdk.tmp jdk
fi
if [ -d jdk/Contents/Home ]; then export JAVA_HOME="$DIR/jdk/Contents/Home"; else export JAVA_HOME="$DIR/jdk"; fi
"$JAVA_HOME/bin/java" -version 2>&1 | head -1

if [ ! -d src/.git ]; then
  echo "== Epsilon のソースを取得"
  git clone -q https://github.com/KoutaChan/Epsilon.git src
fi
git -C src fetch -q origin
git -C src checkout -q "$EPSILON_REF"

JAR="src/epsilon-reviewer/backend/target/epsilon-reviewer-1.0-SNAPSHOT-all.jar"

# Mac 向けの修正(scripts/epsilon-mac.patch)。そのままだと、推論の入力を転送する所で Java ごと落ちる
# (ページ固定のバッファからのコピーが Metal を通るため)。Mac の時だけ別の経路を使うようにする小さな変更で、他の OS の動きは変えない。
# まだ当たっていなければ当てて、ビルドし直す
PATCH="$ROOT/scripts/epsilon-mac.patch"
if git -C src apply --check "$PATCH" 2>/dev/null; then
  echo "== Mac 向けの修正を当てる"
  git -C src apply "$PATCH"
  rm -f "$JAR"
fi

build() { (cd src && bash ./mvnw -q "$@" -pl epsilon-reviewer/backend -am -DskipTests package); }

# 依存が手元に揃っていれば(2 回目以降)、ネットワークもトークンも使わずにビルドできる
if [ ! -f "$JAR" ] && [ -d "$HOME/.m2/repository/ai/djl" ]; then
  echo "== レビュアーをビルド(手元の依存だけで)"
  build -o 2>/dev/null || echo "   手元の依存では足りないので、取得してビルドします"
fi
if [ ! -f "$JAR" ]; then
  echo "== レビュアーをビルド(初回は数分)"
  # 依存の一部(作者の DJL 派生版)は GitHub Packages にあり、公開でも読み取りにトークンが要る(read:packages)。
  # トークンは環境変数で Maven に渡すだけで、ファイルには書かない。GITHUB_TOKEN が無ければ gh のものを使う
  export GITHUB_TOKEN="${GITHUB_TOKEN:-$(gh auth token 2>/dev/null || true)}"
  export GITHUB_ACTOR="${GITHUB_ACTOR:-$(gh api user --jq .login 2>/dev/null || echo x)}"
  if [ -z "$GITHUB_TOKEN" ]; then
    echo "GITHUB_TOKEN(read:packages)が必要です。gh auth login するか、環境変数で渡してください" >&2
    exit 1
  fi
  cat > maven-settings.xml <<'XML'
<settings>
  <servers>
    <server><id>github</id><username>${env.GITHUB_ACTOR}</username><password>${env.GITHUB_TOKEN}</password></server>
  </servers>
</settings>
XML
  build -s ../maven-settings.xml
fi

if [ ! -f "models/$MODEL_ZIP" ]; then
  echo "== 重みを取得($MODEL_TAG)"
  curl -fsSL -o "models/$MODEL_ZIP" "https://github.com/KoutaChan/Epsilon/releases/download/$MODEL_TAG/$MODEL_ZIP"
  curl -fsSL -o "models/SHA256SUMS.txt" "https://github.com/KoutaChan/Epsilon/releases/download/$MODEL_TAG/SHA256SUMS.txt"
  (cd models && grep " $MODEL_ZIP\$\| \*$MODEL_ZIP\$" SHA256SUMS.txt | shasum -a 256 -c -)
  (cd models && unzip -q -o "$MODEL_ZIP")
fi

echo "== 準備できました: $DIR"
