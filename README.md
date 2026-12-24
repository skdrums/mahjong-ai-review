# mahjong-ai-review

天鳳で打った自分の牌譜を複数の麻雀AIに解析させ、**AI と食い違った判断を優先度順に復習する**ための個人用ツール。
ローカルで動かす(サーバーは 127.0.0.1 のみ)。

対応している AI は NAGA(解析レポートの取り込み)、Epsilon-Prism(手元で実行)、pxr-mahjong(手元で実行)、miai(評価用 API)、極雀(検討結果の取り込み)。
天鳳のほかに、PAIFUL の牌譜も取り込んで Epsilon で解析できる(下の「PAIFUL の牌譜」)。

## インストール

ターミナルを使わない人は、配布版のアプリを入れる。インストーラは [Releases](https://github.com/skdrums/mahjong-ai-review/releases) の一番新しい版の「Assets」にある。
自分でソースから動かす時は、一番下の「ソースから動かす」。

アプリは Apple の公証も Windows の署名も受けていないので、**どちらの OS でも最初の 1 回は「外から入手したアプリ」として止められる**。下の手順で解除する(解除するのはこのアプリだけで、OS の保護そのものは切らない。Windows のスマート アプリ コントロールだけは例外)。

### Mac(Apple Silicon のみ)

1. Releases から `Mahjong-AI-Review-<版>-mac-arm64.dmg` をダウンロードする
2. `.dmg` を開き、出てきた窓で「Mahjong AI Review」を「Applications」へドラッグする
3. Launchpad か「アプリケーション」フォルダーから起動する。最初は次のどちらかが出て開けない
   - 「"Mahjong AI Review" は、開発元を検証できないため開けません」「Apple は … マルウェアが含まれていないことを検証できませんでした」
   - 「"Mahjong AI Review" は壊れているため開けません。ゴミ箱に入れる必要があります」(壊れてはいない。同じ理由で止められている)
4. ブロックを解除する(どちらか)
   - **画面から**: 3 のダイアログを「完了」(または「キャンセル」)で閉じる →「システム設定」→「プライバシーとセキュリティ」→ 下の方の「セキュリティ」に出ている「"Mahjong AI Review" は … ブロックされました」の横の「**このまま開く**」を押す → もう一度確認が出るので「このまま開く」→ Mac のパスワード(か Touch ID)を入れる。このボタンは、起動を試みてから約 1 時間だけ出る
   - **ターミナルから**(「壊れている」と出た時はこちら): 次を実行してから、ふつうに起動する

     ```sh
     xattr -dr com.apple.quarantine "/Applications/Mahjong AI Review.app"
     ```

5. 2 回目からは、ふつうに開ける。新しい版に入れ替えた時は、もう一度 4 が要る

- macOS 14 までは、アプリを右クリック(Control + クリック)→「開く」→「開く」でも解除できる。macOS 15 以降はこの方法が無くなり、4 の手順だけになった
- Intel の Mac 向けの配布は無い(Epsilon が使う PyTorch が対応していない)
- 会社や学校の管理下の Mac では、「このまま開く」が出ないように設定されていることがある。その時は管理者に相談する

### Windows(64 ビット)

1. Releases から `Mahjong-AI-Review-<版>-win-x64.exe` をダウンロードする
   - Edge が「一般的にダウンロードされていません」と出して保存を止めた時は、ダウンロードの一覧でそのファイルの「…」→「保存」→「詳細表示」→「保持する」
2. `.exe` を実行する。次のどちらが出るかで、解除の方法が違う
   - **「Windows によって PC が保護されました」(青い画面。Microsoft Defender SmartScreen)**: 「**詳細情報**」を押すと「実行」のボタンが出るので押す
   - **「スマート アプリ コントロールにより、安全でない可能性のあるアプリがブロックされました」**: この画面には実行のボタンが無い。下の「スマート アプリ コントロール」を見る
3. インストーラの画面に従って入れる(入れる場所は選べる。自分だけに入れるので管理者の権限は要らない)
4. スタート メニューの「Mahjong AI Review」から起動する

SmartScreen の画面を出さずに済ませたい時は、実行する前にファイルの「外から入手した」の印を外してもよい: `.exe` を右クリック →「プロパティ」→「全般」の一番下の「セキュリティ: このファイルは他のコンピューターから取得したものです…」の「**許可する**(ブロックの解除)」にチェック →「OK」。PowerShell なら `Unblock-File .\Mahjong-AI-Review-<版>-win-x64.exe`。

**スマート アプリ コントロール**(Windows 11 を新しく入れた PC で有効になっていることがある)は、署名の無いアプリを例外なしで止める。アプリごとに許可する方法が無いので、使うには機能そのものを切るしかない。

1. 「スタート」→「Windows セキュリティ」→「アプリとブラウザー コントロール」→「スマート アプリ コントロールの設定」
2. 「オフ」を選ぶ

- **オフにすると、ほかの署名の無いアプリも止められなくなる**(SmartScreen とウイルス対策は残る)。Windows の版によっては、一度オフにすると Windows を入れ直すまでオンに戻せない。切りたくない時は、このアプリは使わずに下の「ソースから動かす」を使う
- 署名は SignPath Foundation に申請中(下の「Code signing policy」)。通れば、どちらの画面も出なくなる
- ウイルス対策ソフトがインストーラを隔離した時は、そのソフトの「隔離」から元に戻して、除外に入れる。会社の PC では管理者の許可が要ることがある

### 入れた後

- **Epsilon の準備**: 対局を開いて右上の「Epsilon を準備する」を押すと、Java の実行環境と重み(合わせて約 60MB)を取得する(初回だけ)。最初の解析の時に、Epsilon が PyTorch(約 100MB)を取得するので少し待つ
- **pxr の準備**(使う時だけ): 同じ場所の「pxr を準備する」を押すと、Python・pxr-mahjong・PyTorch・重み(合わせて約 250MB、入れた後は約 1GB)を取得する(初回だけ。数分)
- **データの場所**: Mac は `~/Library/Application Support/Mahjong AI Review/`、Windows は `%APPDATA%\Mahjong AI Review\`(`data/` が半荘と反省の記録、`engines/` が Epsilon と pxr)
- **消し方**: Mac は「アプリケーション」のアプリをゴミ箱へ。Windows は「設定 → アプリ → インストールされているアプリ」からアンインストール。どちらもデータの場所は残るので、記録も消す時はそのフォルダーを消す

### ソースから動かす

Node.js 22 以上と Git が要る(Mac は `brew install node git`、Windows は [nodejs.org](https://nodejs.org) と [git-scm.com](https://git-scm.com) のインストーラ)。自分でビルドしたものは「外から入手したアプリ」にならないので、上のブロックは出ない。

```sh
git clone https://github.com/skdrums/mahjong-ai-review.git
cd mahjong-ai-review
npm install
npm run build && npm start     # http://127.0.0.1:5178 をブラウザで開く
```

AI の準備は下の「AI ごとの準備と注意」(Epsilon は `bash scripts/setup-epsilon.sh`。Mac / Linux 向けのスクリプトで、Windows では配布版のアプリの「Epsilon を準備する」を使う。pxr は、画面の「pxr を準備する」が Mac でも Windows でも使える)。

## 使い方

```sh
npm install
npm run build && npm start     # http://127.0.0.1:5178
# 開発時: npm run dev          # http://localhost:5177(API は 5178)
```

1. 画面左の「取り込み」に、天鳳の牌譜リンク(`https://tenhou.net/0/?log=…`)か NAGA の解析レポートの URL を貼る(改行で複数、混ぜてよい)。CLI なら `npm run import -- <URL>...`
   - 天鳳のリンクだけなら、手順だけの半荘が入る(AI の評価は無し)。そこから Epsilon / miai で解析する。後から同じ半荘の NAGA の URL を取り込めば、NAGA の評価が加わる(入れてあった他の AI の結果は残る)
   - Epsilon の準備ができていれば、取り込みに続けて自動で解析が走る(設定で切れる)
   - miai は右上の「miaiで解析」を押した時だけ走る
   - pxr は右上の「pxrで解析」を押した時だけ走る(準備は下の「pxr-mahjong」)
   - 極雀は、検討ページのリンク(`https://gokujan.com/review/…`)を同じ欄に貼ると、取り込み済みの同じ対局に評価が加わる(下の「極雀」)
   - PAIFUL は、牌譜ビューアのリンク(`https://paiful.com/game/…/….json`)を同じ欄に貼る(下の「PAIFUL の牌譜」)
2. 右の「反省キュー」を上から開く。盤面に各 AI の推奨度(手牌の上のバー)、下に選択肢ごとの表が出る
3. 原因のタグとメモを付けて「チェックして次へ」。見返したい判断は「★ 保存する」に印を付ける

左上で画面を切り替える。

- **反省**: 上の流れ。右の列は「反省キュー」と「AI同士の違い」のタブ
- **保存**: 「★ 保存する」を付けた判断を、対局をまたいで並べる(タグで絞れる)。その局面の盤面全体をカードにしたグリッドで、カードを押すとその局面が開く。横に並べる数は右上で 2〜5 列から選べ(盤面は幅に合わせて縮む。選んだ数はブラウザが覚える)
- **統計**: 自分と相手(NAGA / 人間、名前ごとにも分けられる)の成績、AI との一致率、AI の打ち筋、指標ごとの推移
- **対戦**: Epsilon を相手に半荘を打ち、局ごと(か半荘の後)に Epsilon と miai で振り返る(下の「AI と対戦」)

キー操作(牌譜ビューア。PAIFUL と同じ割り当て): `←` `→` 1手 / `Shift+←` `→` 1巡(手前の席の次の切り番へ) / `Space` 再生・停止(1 秒ごと) / `W` `S` 視点を回す / `A` `D` 前・次の反省項目(PAIFUL では長考。この牌譜には打牌時間が無いため) / `Delete` `Enter` 前・次の局。PAIFUL に無いキーとして `C` チェックして次へ、`H` AI の解析を出す・隠す。名前札を押すとその席が手前になる。

- 盤面を 1 手ずつ動かして反省項目の局面に来ると、右の一覧でその項目が光る。「★ 保存する」などの記録は、今光っている(= 今の盤面の)判断に付く。一覧に無い判断でも、手前の席の判断がある局面なら同じように保存できる
- 盤面の上の「AIの解析」(`H` キー)を外すと、AI の解析(手牌の上のバー、下の選択肢の表、右の一覧の AI の推奨)が隠れる。自分で考えてから答えを見たい時に使う。切り替えはブラウザが覚える
- 反省キューは「時系列順」にチェックを入れると、優先度の段ごとではなく局と手順の順に並ぶ(段は項目の横の印で分かる)
- キー操作は、一覧やチェックを押した後でもそのまま効く。メモを書いている間だけ効かず、`Esc` で欄を抜けると戻る

## 配布版のアプリ(Mac / Windows)

入れ方と、OS のブロックの解除は上の「インストール」。

- アプリを消してもデータの場所(「インストール」の「入れた後」)は残る
- 同梱している Epsilon の AI レビュアー(jar)は GPL-3.0。ソースの場所・当てている修正・ライセンスは、アプリの中の `resources/epsilon/`(Mac は `Mahjong AI Review.app/Contents/Resources/epsilon/`)に入れてある

作り方(開発者向け):

```sh
npm run app:dev      # 手元で Electron として動かす
npm run app:dist     # release/ にインストーラを作る(その OS のぶん)
npm run smoke        # まっさらな置き場所で、Epsilon の準備と 1 半荘の解析が通るか
```

- `electron/main.ts` が `server/` をそのまま読み込んで動かし、窓でその画面を開く。置き場所は環境変数(`DATA_DIR` / `EPSILON_DIR` / `EPSILON_JAR` / `DIST_DIR`)で渡す
- 同梱する jar は `scripts/fetch-epsilon-jar.mjs` が Releases の `epsilon-reviewer-107d297` から取る(gh が要る)。Epsilon を上げる時は、`scripts/setup-epsilon.sh` でビルドした jar で同じ形の zip を作って新しいタグに置き、スクリプトのタグとチェックサムを直す
- **リリースのしかた**: `npm version <版> --no-git-tag-version` で `package.json` の版を上げる PR を作り、main にマージする。GitHub Actions(`.github/workflows/desktop-app.yml`)が Mac と Windows でビルドと動作確認をして、両方通ったら `v<版>` のタグを打ち、インストーラを付けた Release を公開する(変更点は、前の版からマージした PR の一覧が入る)。版を上げていないマージではリリースしない
  - Mac のランナーが混雑で割り当てられずに落ちることがある。その時は Actions の画面で「Re-run failed jobs」を押す(Release は両方通るまで公開されない)
  - `v*` のタグを手で push しても、同じ流れで公開される(タグと `package.json` の版が同じ時だけ)

## AI ごとの準備と注意

| AI | 何をするか | 範囲 | 時間の目安 |
|---|---|---|---|
| NAGA | 解析レポートの JSON を読む(解析の依頼は NAGA の画面で) | 全席 | すぐ |
| Epsilon-Prism | 手元でレビュアーを起動して解析する | 全席 | 1 半荘で数秒(Apple Silicon・CPU) |
| pxr-mahjong | 手元の Python で pxr を動かして、判断の局面ごとに聞く | 全席 | 1 半荘で 5 秒ほど(Apple Silicon・GPU) |
| miai | 評価用 API に自分の席の視点で手順を送り、判断の局面ごとに聞く | 自分の席だけ | 1 半荘・1 モードで約 5 分(約 130 回、2 秒に 1 回まで) |
| 極雀 | 検討ページのリンクから検討結果を読む(検討の依頼は極雀の画面で) | 検討した席だけ | すぐ |

### Epsilon-Prism

```sh
bash scripts/setup-epsilon.sh   # 初回だけ。engines/epsilon/ に JDK 21・ソース・重みを置いてビルドする
```

- Mac では Epsilon をそのままビルドすると、推論の入力を転送する所で Java ごと落ちる(ページ固定のバッファからのコピーが Metal を通るため)。`scripts/epsilon-mac.patch`(Mac の時だけ別の経路で渡す 14 行の変更)を `setup-epsilon.sh` が当ててからビルドする。Apple Silicon で 1 半荘の解析が通ることを確認済み(2026-12-09)
- Epsilon は切り上げ満貫なしで牌譜を検算するので、切り上げ満貫ありの卓(NAGA 対戦のロビーなど)の牌譜は、4 翻 30 符・3 翻 60 符の和了を標準の点数に直して渡している(`src/core/kiriage.ts`。手順は同じで、持ち点が数百点ずれる)
- ビルドに GitHub のトークン(read:packages)が要る。作者の DJL 派生版が GitHub Packages にあり、公開パッケージでも読み取りに認証が必要なため。スクリプトは `GITHUB_TOKEN`(無ければ `gh auth token`)を環境変数で Maven に渡すだけで、ファイルには書かない
- うちのサーバーが必要な時に `java -jar … serve`(127.0.0.1:5188)を起動し、牌譜を mjai 形式で渡して結果の文書を受け取る。ログは `engines/epsilon/server.log`
- 作者の注意書き: 対局中に AI の判断を見ること・AI に打たせることは禁止。ここでは終わった牌譜の検討にだけ使う
- コードは GPL-3.0、重みは MIT。このリポジトリには含めていない(`engines/` は git 管理外)

- **トビなしの卓など、天鳳の東南戦と終わり方が違う半荘**: Epsilon は「0 点未満が出たら終局」などのルールで牌譜を検算するので、その後も続く半荘はそのままでは断られる。断られた時は、Epsilon が終局と見なす所で牌譜を区切り、区切りごとに解析して結果をつなぐ(`src/core/epsilonSegments.ts`)。マイナス点の人がいる間は 1 局ずつの解析になる。Epsilon はその局面を「この局で終わる半荘」として見るので、トビなしを前提にした押し引きにはならない
- **途中流局なしの個室の半荘**: Epsilon は四風連打などの途中流局で局が終わるものとして検算するので、途中流局なしの個室でその後も続いた局は再生できない。区切っても断られた時は 1 局ずつ渡し、再生できない局だけ飛ばして、解析のボタンの下に知らせる(残りの局は解析される)

### pxr-mahjong

[pxr-mahjong](https://github.com/ShintaroMinami/pxr-mahjong)(PxR attention の方策モデル。天鳳ルール・4 人・半荘・赤あり)を手元で動かす。局面は外に送らない。

- **準備**(1 回だけ。どちらか)
  - **画面から**: 対局を開いて右上の「pxr を準備する」を押す(Apple Silicon の Mac と 64 ビットの Windows。配布版のアプリでも、ソースから動かしている時でも同じ)。Python 本体([python-build-standalone](https://github.com/astral-sh/python-build-standalone) の単体配布)・pxr-mahjong・PyTorch・重みを `engines/pxr/`(アプリではデータの場所の `engines/pxr/`)に取得する。取得は約 250MB、入れた後は約 1GB、数分かかる。OS に Python が入っていなくてよく、入っている Python には触らない。消す時はそのフォルダーを消す
  - **スクリプトで**(Mac / Linux): `bash scripts/setup-pxr.sh`。手元の Python(3.12 以上)で `engines/pxr/venv` に仮想環境を作って入れる。重み(約 30MB)は最初の解析の時に pxr が `~/.cache/pxr-mahjong/models` へ取得する
- **Windows**: pxr-mahjong と yamawake は作者の配布が Linux と Apple Silicon の Mac だけなので、このリポジトリの Actions(`.github/workflows/pxr-wheels.yml`)で作者のタグを修正なしでビルドして、Releases の `pxr-wheels-1.0.1` に置いてある。「pxr を準備する」はそれを取得する。Windows の PyTorch は CPU で計算する版(NVIDIA の GPU は使わない)
- **重みは CC BY-NC 4.0(非営利のみ)**。コードは MIT。このリポジトリにも配布版のアプリにも重みは入れていない
- **しくみ**(`server/pxr_review.py`): 牌譜を局ごとに再生して全員ぶんの判断の局面を作り([yamawake](https://github.com/ShintaroMinami/yamawake-mahjong-arena) の牌譜再生)、局面ごとに「選べる手ぜんぶの確率」を聞く。pxr が返すのは方策の確率(その手を選ぶ割合)で、Epsilon・miai と同じ扱いで判断に分ける。局面ごとに独立に聞くので、1 局ずつ・打ちかけの対戦でも解析できる
- **天鳳ルールと違う進み方をした局**: 再生は天鳳ルールなので、途中流局なしの個室で四風連打の後も続いた局などは、再生できた所までの結果になる(解析のボタンの下に知らせる)。PAIFUL の牌譜も同じ(赤なしなど、ルールの違う局は途中までか、聞けない)。東風戦も聞けるが、モデルは半荘戦で学習している
- 使う重み・計算する場所は環境変数で替えられる: `PXR_WEIGHTS`(登録名か `.pt` のパス)、`PXR_DEVICE`(`cuda` / `mps` / `cpu`。既定は GPU があれば GPU)、`PXR_PYTHON`(pxr-mahjong を入れた別の Python)
- CLI: `npm run analyze -- pxr <牌譜ID>`

### miai

- 使っているのは公開されている評価用 API(https://riichi.miai.moe/api/act/docs)。**説明には「自分で回す対局で bot の強さを測るため。ライブ対局には使わない」とあり、牌譜の検討は明記された用途ではない**。Web の検討画面には 1 日の回数上限と人間確認がある。続けて使う前に、運営に確認するのがよい(連絡先はサイト下部の「問題を報告」)
- 送るのは手順だけで、プレイヤー名は送らない。送った内容は miai 側に期限なしで残る(プライバシーポリシー)
- 間隔は 2.2 秒。429 が返ったら Retry-After に従って待つ
- モードは設定で選ぶ(バランス / トップ狙い / ラス回避)。複数選ぶとモードごとに 1 つの AI として数え、時間もその分かかる
- CLI: `npm run analyze -- miai <牌譜ID>`(`all` で、まだ解析していない対局ぜんぶ)。Epsilon も同じ形

### 極雀

- 極雀(https://gokujan.com)で検討した後、検討ページのリンク(`https://gokujan.com/review/{ID}`。`?kyoku=…` が付いたままでよい)を取り込みの欄に貼る。ログインは要らない
- 検討結果には牌譜の ID が入っていないので、**同じ対局を先に(または同じ欄で一緒に)天鳳のリンクか NAGA のレポートで取り込んでおく**。配牌とドラ表示牌で同じ対局を探して、そこに評価を足す。見つからなければ取り込まない
- 入るのは極雀で検討した席(ふつうは自分)の、検討に使ったモデル 1 つぶん。別のモデルで検討したリンクを貼ると、モデルごとに 1 つの AI として並ぶ。複数モデルの比較で検討した時も、入るのは主のモデルだけ
- **公開された API ではない**。検討ページが読んでいるものと同じ所から、貼ったリンク 1 件につき 2 回だけ取りに行く。極雀の利用規約(8条)はスクリプトでの大量の取得と、検討結果をまとめて集めることを禁じているので、まとめての取得や定期的な取得には使わない。極雀の側の作りが変わると動かなくなる
- 値の読み方が他の AI と違う(`src/core/gokujan.ts`)。極雀の値は「立直」「暗槓」と打牌 1 枚ずつを同列に並べたもので、最善でも 1〜2 割と平ら。そのため
  - 不一致の重さは値の差ではなく極雀の判定で決める: good → 僅差、inaccuracy / mistake → 不一致、blunder → 悪手
  - 立直・槓は「その手」と「それ以外で最大の手」の比で表す。打牌の表の値は極雀の画面の % と同じ
  - 値が平らなので、「AI同士の違い」では他の AI より割れて見える

## PAIFUL の牌譜

[PAIFUL](https://paiful.com) の牌譜(プロの対局など。電脳麻将の牌譜形式)を取り込んで、Epsilon で解析する。

- **取り込み方は 2 つ**
  - 牌譜ビューアのリンク(`https://paiful.com/game/{試合ID}/{ファイル名}.json`。後ろに `?r=…` が付いたままでよい)を取り込みの欄に貼る。PAIFUL の会員のログインと、接続先の設定が要る(下)
  - 牌譜のファイル(JSON)が手元にあれば、取り込みの欄の下の「PAIFUL の牌譜ファイルを取り込む」で選ぶ。ログインも設定も要らない
- **リンクから取る時の準備**(1 回だけ)
  1. 接続先を設定する。環境変数 `PAIFUL_API_BASE`(PAIFUL の API の場所)と `PAIFUL_FIREBASE_API_KEY`(PAIFUL のログインに使う Firebase のウェブ API キー)を渡して起動するか、`data/paiful.json` に `{ "apiBase": "…", "firebaseApiKey": "…" }` と書く。値はこのリポジトリには入れていない
  2. 画面左の「PAIFUL」でログインする(メールアドレスとパスワード。Google でログインしている会員は、PAIFUL のログイン画面の「パスワードを忘れた方」からパスワードを設定すると使える)。パスワードは Firebase のログインに 1 回送るだけで保存しない。保存するのは更新用のトークンだけ(`data/paiful-session.json`。ログアウトで消える)
  - 取れるのは、その会員が PAIFUL で見られる牌譜だけ(公開の範囲とプランは PAIFUL の側で確かめる)。貼ったリンクを 1 件ずつ取るだけで、まとめての取得は作っていない
- **画面**: 自分の対局ではないので、手前に置いた席の人を「自分」として反省キューが出る(`W` `S` か名前札で席を替えると、その人のキューになる)。一覧には順位の代わりに試合名が出る。統計には入れない
- **miai では解析しない**(局面を外部のサーバーに送り、送った内容が残るため。ボタンも出さない)
- **pxr でも解析できる**(手元で計算するだけ)。ただし pxr の重みは非営利のみ(CC BY-NC 4.0)で、再生は天鳳ルールなので、団体のルールで進み方が違う局は途中までになる
- **Epsilon への渡し方**(`src/core/epsilonSegments.ts` の `epsilonKyokuSegments`)。Epsilon は天鳳のルールで牌譜を再生して局末の点まで照合するので、団体のルールで打った牌譜はそのままでは通らない。そこで **1 局ずつ**、次のように直した牌譜にして渡す。判断の評価は局面ごとなので、結果は元の局面の位置に入る
  - 局末(和了の点・流局の精算)は、手順を再生して天鳳のルールで付け直す(`src/core/play/tenhouEnd.ts`。切り上げ満貫、連風牌の符、聴牌の宣言、一発・裏ドラの有無などの違いを吸収する)。局と局のつながり(連荘・トビ・西入)は 1 局ずつなので関係しない
  - 持ち点は、合計が 100000 になるよう 4 人から同じだけ引く(30000 点持ちのルール。点差は変わらない)
  - 山の残りが 4 枚未満の立直(天鳳では打てない)は、立直なしの打牌として渡す
  - 赤なしのルールで普通の 5 が 4 枚とも見えている色は、1 枚を赤として渡す(天鳳の牌は各色に赤が 1 枚)。ドラ表示牌にあればそれを、無ければ手に持たれている間が一番短い 1 枚を選び、持っている間のその人の判断は評価を入れない
  - それでも天鳳のルールで再生できない局(途中流局なしのルールで続いた局、牌の枚数が合わない局など)は、その局だけ飛ばして、解析のボタンの下に知らせる
- **評価の読み方の注意**: Epsilon-Prism は天鳳のルール(赤あり・一発裏あり・25000 点持ち)で学んだ AI。ルールの違い(赤なし、一発・裏ドラなし、順位点の大きさなど)は評価に反映されない
- 画面に出る局末の点・役・最終の点は、牌譜に書かれた実際のもの(団体のルールのまま)

## AI と対戦

左上の「対戦」で、AI を相手に半荘を打てる。打った半荘は対局の一覧に入り、ふつうの対局と同じように反省できる(統計には入れない)。

- **相手**: 3 人それぞれを選ぶ。席(起家)は毎回ランダム
  - Epsilon-Prism … 手元の Epsilon が、いちばん評価の高い手を打つ
  - Epsilon-Prism(ゆらぎ)… 評価に応じた確率で手を選ぶ(少し甘く、毎回ちがう打ち方になる)
  - かんたん bot … 牌効率だけで打つ。鳴かない。Epsilon の準備が無くても動く
- **miai は相手にできない**: miai の API の説明に「自分で回す対局で bot の強さを測るためのもので、ライブ対戦には使わない(not for live play)」とあるため。局後の解析には使う
- **打牌スピード**: 速い / 普通 / 遅い(AI が 1 手にかける時間。0.35 秒 / 0.9 秒 / 1.8 秒)
- **振り返り**: 「1 局ごと」か「半荘を通し」
  - 1 局ごと … 局が終わるたびに Epsilon(全員ぶん)と miai(自分の手だけ)で解析を始める。「この局を振り返る」で牌譜ビューアが開き、「対戦に戻る(次の局へ)」で次の局が始まる
  - 半荘を通し … 解析は半荘が終わってからまとめて
- **操作**: 手牌を押すと切る。ポン・チー・カン・リーチ・ツモ・ロン・九種九牌・パスはボタン。リーチはボタンを押してから宣言牌を選ぶ。「自動和了」「鳴きなし」「ツモ切り」の切り替えあり。立直後は自動でツモ切り
- **手出し / ツモ切り**: 相手がツモ切りした時は横に置いたツモ牌がそのまま消え、手出しの時はツモ牌を横に置いたまま手牌の 1 枚が抜けて、少ししてから詰まる。抜ける位置はランダム(本当の位置を見せると、並べ方から手牌を読めてしまうため)。河のツモ切りの牌には薄い黄色が載る(色の無い牌が手出し。「河のツモ切りに色を付ける」で切り替え。牌譜ビューアにも同じ切り替えがある)
- **効果音**: ツモ・打牌・鳴き・リーチ・和了・流局で鳴る(PAIFUL と同じ合成音)。「効果音」ボタンで on/off
- **1 局ごとの振り返りで開く場所**: 今打った局が開き、反省キューもその局だけに絞られる(「今打った局だけ」を外すと半荘ぜんぶ)
- **ルール**: 天鳳の東南戦(喰いタン・後付け・赤あり、25000 点持ち 30000 点返し、西入あり、ダブロンあり、途中流局あり、トビ終了)
- 打ちかけの対戦はサーバーを止めると消える。終わった局までは半荘として保存してある

### しくみ

- 進行は `src/core/play/`(1 局 = `round.ts`、半荘 = `match.ts`)。手順は牌譜と同じ mjai のイベント列に積む。合法手・役・点数は [@kobalab/majiang-core](https://github.com/kobalab/majiang-core)(MIT)を使う
- **山の乱数**(`src/core/play/wall.ts`): 半荘ごとに暗号用の乱数で 256 ビットの種を作り、局ごとの山は「種 + 局の通し番号」を SHA-512 に通した乱数列で Fisher–Yates で混ぜる(添字は、はみ出た値を捨てて引き直すので偏らない)。先の山は予測できず、種があれば後から同じ山を作り直せる。種は打っている間はサーバーの中だけに置き、半荘が終わってから半荘のデータ(`playSeed`)に書く。`npx tsx scripts/play-verify-wall.mts <対局ID>` で、保存した半荘の配牌・ツモ・ドラ表示が種と合うかを照らせる。席決めも暗号用の乱数
- Epsilon のレビュアーは「ルール上きちんと終わった半荘」しか読まない。そこで 1 手ごとに、今の局を全員ツモ切りで最後まで進め、その後ろに半荘が終わるまで「親が天和で和了る局」を足した牌譜を作って渡し、今の局面の判断だけを読む(1 手 0.3 秒ほど)
- そのため、進行は Epsilon の検算(牌譜を再生して点数まで照合する)と同じ結果にならないといけない。`npx tsx scripts/play-conformance.mts` で、bot 同士の自己対戦の牌譜を Epsilon の検算に通して確かめる(230 半荘ぶん・1103 本を通過)
- Epsilon から答えを取れなかった手は、かんたん bot が代わりに打つ(画面に出る)

## AI 同士の違い

2 つの AI が別々の手を、互いに相手の手を低く見ながら推している判断を、割れ具合の大きい順に並べる(自分の手は関係ない。AI ごとの打ち筋の違いを見るためのもの)。

- 割れ具合 = min( A での(A の最善 − B の最善), B での(B の最善 − A の最善) )。片方でも相手の手を僅差と見ていれば小さい
- 0.5 以上を出す(`src/core/divergence.ts` の `DIVERGE_MIN`)。AI が 3 つ以上なら、いちばん割れている組み合わせで決める
- 既定は自分の席の判断だけ。「他家の局面も」で 4 人ぶん

## 統計

項目と定義はスプシ「NAGA対戦管理」の集計と同じ(`src/core/stats.ts`。同じ半荘でスプシと同じ値になることをテストしている)。

- 列は 自分 / 相手NAGA(名前に NAGA を含む相手)/ 相手(人間)。「相手を名前ごとに分ける」で相手 1 人ずつ
- 「AI の打ち筋」は、自分が立直できた手番・鳴けた場面で、AI なら立直する/鳴く割合と、同じ場面での自分の実際
- 一発率・裏ドラ率は、役の内訳を持つ牌譜でだけ数える(この機能より前に取り込んだ半荘は、取り込み直すと入る)
- 表の行を押すと、その指標の推移(通算 / 対局ごと)がグラフに出る

## 反省キューの優先度

自分の判断(打牌・立直・鳴き・槓)のうち、AI と食い違ったものだけを並べる。

| 段 | 条件 |
|---|---|
| S | 全 AI と不一致、かつ AI 同士は同じ手で合意(自分だけ違う) |
| A | 2つ以上(全部ではない)の AI と不一致 |
| B | 全 AI と不一致だが、AI 同士も割れている(難問) |
| C | 1つの AI とだけ不一致(既定では出さない。設定で出せる) |

- 「不一致」は最善手との差が 0.2 以上、または自分の選択の推奨度が 5% 未満(悪手)のもの。差が 0.2 未満は「僅差」で数えない(`src/core/judge.ts` の `CLOSE_LOSS` / `BAD_VALUE`)
- 段の中は、不一致の AI が合意しているものを先に、次に差の大きい順
- NAGA は選んだタイプ(ニシキ・ウロボロスなど)それぞれを、miai は選んだモードそれぞれを 1 つの AI として数える
- AI によって評価のある判断が違う(miai は自分の席だけ、など)。段は、その判断を評価した AI の中で決める

## データ

- `data/`(git 管理外。`DATA_DIR` で変更可)
  - `games/{牌譜ID}.json` … 共通形式にした半荘
  - `reviews.json` … チェック・タグ・メモ・保存の印
  - `settings.json` … 自分の名前など
  - `paiful.json` / `paiful-session.json` … PAIFUL の接続先と、ログインの更新用トークン(リンクから取り込む時だけ)
- 同じ牌譜を取り込み直すと半荘は上書きされ、反省の記録は残る

## 構成

```
src/core/   画面にもサーバーにも依存しない部分
  types.ts  共通形式(Game / Decision / AiEval)。AI を足す時はここに合わせる
  naga.ts   NAGA のレポート → 共通形式(値の読み方は NAGA のビューアと同じ規則)
  joint.ts  「選べる手ぜんぶの確率」→ 打牌・立直・鳴き・槓の判断に分ける。AI の結果を半荘に入れる
  epsilon.ts / miai.ts / pxr.ts  それぞれの出力 → joint.ts の形
  gokujan.ts 極雀の検討結果 → 判断ごとの評価(位置は牌譜と突き合わせて決める)
  mjai.ts   半荘を mjai のイベント列にする(他の AI に渡す時)
  tenhou.ts 天鳳の牌譜(mjlog)→ 共通形式
  paiful.ts / paifulPaifu.ts  PAIFUL の牌譜のリンクと、牌譜(電脳麻将の形式)→ 共通形式
  epsilonSegments.ts  Epsilon に渡す牌譜の区切り(トビなしの卓、PAIFUL の牌譜の 1 局ずつ)
  divergence.ts  AI 同士の違い
  stats.ts / shanten.ts  統計(回数と指標)・向聴数
  queue.ts  反省キューの段分けと並び
  board.ts  mjai のイベント列から盤面を作る
  play/     対戦の進行(round.ts = 1 局、match.ts = 半荘と AI に渡す牌譜、bot.ts = 手の選び方、mj.ts = 点数計算ライブラリとの橋渡し、tenhouEnd.ts = 局末を天鳳のルールで付け直す)
server/     保存(JSON ファイル)・取り込み・API・解析のジョブ(epsilon.ts / miai.ts / pxr.ts + pxr_review.py / jobs.ts)・極雀の検討結果の取得(gokujan.ts)・PAIFUL の牌譜の取得とログイン(paiful.ts)・対戦(play.ts)
src/web/    画面(React)。牌画像は ramu の classic 配色
test/       NAGA の実レポート 1 件で、スプシ「NAGA対戦管理」の値と一致することを確認
            天鳳の牌譜はリポジトリに置かない(再配布できないため)。test/fixtures/local/ に置いた時だけ、牌譜を読むテストが走る(test/localFixture.ts)
            PAIFUL の牌譜も置かない。変換は bot の自己対戦で作った半荘を PAIFUL の形式にして往復で確かめる(test/paiful.test.ts。手元の牌譜は test/fixtures/local/paiful/*.json)
```

AI を足す時は、その AI の出力を `JointDecision`(局面ごとの全選択肢の確率)にするアダプタを `src/core/` に足し、`mergeEngine` で半荘に入れる。キューと画面はモデルの数に合わせて動く(色は AI ごとに色み、同じ AI の中は濃淡 3 段)。

## ライセンス

[GNU Affero General Public License v3.0](LICENSE)。

配布版のアプリに入っている他のソフトウェア:

| もの | ライセンス | 場所 |
|---|---|---|
| Epsilon の AI レビュアー(jar。Mac 向けの修正を当ててビルドしたもの) | GPL-3.0(中の第三者のものは同梱の `LICENSES/`) | [KoutaChan/Epsilon](https://github.com/KoutaChan/Epsilon)。アプリの中の `resources/epsilon/` にソースの場所と修正を入れてある |
| Epsilon-Prism の重み(初回に取得) | MIT | 同上の Releases |
| pxr-mahjong の橋渡し(`server/pxr_review.py`。pxr-mahjong 本体と重みは入っていない) | このリポジトリと同じ | — |
| pxr-mahjong と [yamawake](https://github.com/ShintaroMinami/yamawake-mahjong-arena)(「pxr を準備する」で取得。Windows 向けはこのリポジトリの Releases の `pxr-wheels-1.0.1`) | MIT | [ShintaroMinami/pxr-mahjong](https://github.com/ShintaroMinami/pxr-mahjong) |
| pxr の重み(「pxr を準備する」で取得) | CC BY-NC 4.0(非営利のみ) | 同上の Releases |
| Python の実行環境(「pxr を準備する」で取得) | PSF License ほか | [astral-sh/python-build-standalone](https://github.com/astral-sh/python-build-standalone) |
| PyTorch・riichienv・numpy など(「pxr を準備する」で pip が取得) | それぞれのライセンス(PyTorch は BSD-3-Clause、riichienv は Apache-2.0) | [PyPI](https://pypi.org) |
| [@kobalab/majiang-core](https://github.com/kobalab/majiang-core) | MIT | 対戦の合法手・役・点数 |
| Electron / React | MIT | アプリの枠・画面 |
| 牌画像(`src/web/tiles/`。PAIFUL の classic 配色) | 作者(skdrums)の許可のもとで、このリポジトリと一緒に配布 | [PAIFUL](https://paiful.com) |
| Java の実行環境(Eclipse Temurin。初回に取得) | GPL-2.0 with Classpath Exception | [adoptium.net](https://adoptium.net) |

## Code signing policy

Windows 版のインストーラとアプリは、次の形で署名する(SignPath の審査が通ってから。それまでは署名なし)。

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

- Committers and reviewers: [skdrums](https://github.com/skdrums)
- Approvers: [skdrums](https://github.com/skdrums)
- 署名するのは、このリポジトリのソースから GitHub Actions(`.github/workflows/desktop-app.yml`)がビルドしたものだけ

### Privacy policy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

利用者が操作した時にだけ、次の通信をする。利用状況の収集や自動の送信はしない。

- 牌譜・解析結果の取り込み(貼った URL の先: 天鳳 / NAGA / 極雀 / PAIFUL)
- PAIFUL にログインした時: メールアドレスとパスワードを Firebase(Google)のログインに送る。パスワードは保存しない
- 「miaiで解析」を押した時: 手順(プレイヤー名は含めない)を miai(riichi.miai.moe)に送る。送った内容は miai 側に残る([miai のプライバシーポリシー](https://miai.moe/privacy))
- 「pxr を準備する」を押した時: Python の実行環境・pxr-mahjong・重み(GitHub)、PyTorch などの依存(pypi.org)を取得する。解析の時は通信しない(局面は送らない)。スクリプト(`scripts/setup-pxr.sh`)で準備した時は、最初の解析の時に重みを GitHub から取得する
- 「Epsilon を準備する」を押した時と最初の解析の時: Java の実行環境(adoptium.net)、重み(GitHub)、PyTorch(pytorch.org)を取得する

## これから

- 原因タグ別の集計と、スプシ「NAGA対戦管理」への反映
- スプシの URL 一覧からの自動取り込み
