# 🏕️ キャンプしおり（camp-shiori） v2.0.0

ソロキャンプ・車中泊の旅程を作り、**指定した家族・友人（登録会員）だけ**に公開できるWebアプリです。

公開URL：https://kenken6291.github.io/camp-shiori/

## 構成

```
GitHub Pages（index.html / style.css / app.js / config.js）
   ⇅  fetch（Content-Type: text/plain）
GAS（gas/Code.gs） ── スプレッドシート（会員・しおり・ファイル台帳）
                   ├─ Google ドライブ（写真・ナレーション音声）
                   ├─ Gemini API（4 Hydrogen / 4 Neon / 4 Carbon、APIキー3本を順に切替）
                   └─ Gemini TTS（読み上げ）
Google Earth Studio … KML書き出し／背景動画（config.js で指定）
```

## ファイル

| ファイル | 役割 |
|---|---|
| `index.html` | 画面 |
| `style.css` | デザイン |
| `app.js` | 画面の動き（バージョン：`APP_VERSION`） |
| `config.js` | **GAS URL** などの設定 |
| `manifest.json` / `assets/icon.svg` | ホーム画面に追加用 |
| `gas/Code.gs` | GAS に貼るコード（バージョン：`GAS_VERSION`）※公開はされません |
| `.github/workflows/deploy.yml` | main に push すると自動で Pages に公開 |

旧版の `Code.gs`（ルート）・`src/`・`data.json` は不要なので削除してください。

## セットアップ

### 1. GAS
1. https://script.google.com で新しいプロジェクトを作り、`gas/Code.gs` を貼り付けて保存
2. 関数 **`setup`** を実行 → 権限を許可（スプレッドシートと Drive フォルダが自動作成されます）
3. ⚙️ プロジェクトの設定 → **スクリプト プロパティ** に追加

| キー | 内容 |
|---|---|
| `GEMINI_API_KEY_1` | 第1優先のAPIキー（必須） |
| `GEMINI_API_KEY_2` | 第2優先（任意） |
| `GEMINI_API_KEY_3` | 第3優先（任意） |
| `APP_URL` | （任意）メールに載せるURL。既定 `https://kenken6291.github.io/camp-shiori/` |
| `MODEL_HYDROGEN` / `MODEL_NEON` / `MODEL_CARBON` | （任意）モデルIDの上書き |
| `MODEL_FALLBACKS` | （任意）予備モデル。既定 `gemini-flash-latest` |
| `TTS_MODELS` | （任意）読み上げモデル。既定 `gemini-3.8-flash-tts,gemini-2.5-flash-preview-tts` |

`SPREADSHEET_ID` / `DRIVE_FOLDER_ID` / `PEPPER` は setup が自動で入れます（PEPPERは変更しないこと）。

4. （確認）関数 `testGemini` を実行してログに応答が出ればOK
5. **デプロイ → 新しいデプロイ → ウェブアプリ**（実行：自分／アクセス：全員）→ URLをコピー

> ⚠️ Code.gs を直したら「デプロイを管理 → ✏️ → バージョン：新バージョン → デプロイ」が必要です。

### 2. GitHub
1. `config.js` の `GAS_URL` に上のURLを貼る
2. 全ファイルを push（Settings → Pages の Source は「GitHub Actions」のまま）
3. Actions が緑になれば公開完了。ログイン画面下に「アプリ v2.0.0 ／ サーバー v2.0.0」と出れば接続OK

### 3. Google Earth Studio（任意）
- しおり画面「AI・音声」→「🌍 書き出す」で KML と座標一覧を作れます
- Earth Studio で作った動画を `assets/earth-bg.mp4` に置き、`config.js` の `EARTH_BG_VIDEO` に指定するとログイン画面の背景になります

## 主な機能
- 会員登録（4項目の同意必須）→ 仮パスワードをメール送信 → 初回ログインでパスワード変更を強制
- パスワード忘れ → 仮パスワード再発行／👁️ 表示・非表示／メニューからパスワード変更／5回失敗で30分ロック
- しおりは**既定で非公開**。「公開管理」でスイッチ切替＋公開相手（複数）を一覧で管理
- LINE・その他アプリ・リンクコピーで共有（権限チェックはGAS側）
- AI：自動モード／4 Hydrogen／4 Neon／4 Carbon ＋ 思考レベル。APIキー1→2→3の順に自動切替
- ナレーション：前置き（「〜で読み上げてください」等）を除去して Gemini TTS で読み上げ、Driveに保存
- 音声入力：無音で途切れても自動で再開（もう一度押すまで聞き取り）
- 写真：Drive に保存し、公開相手だけが閲覧
