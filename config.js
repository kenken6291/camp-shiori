/**
 * キャンプしおり — 設定ファイル
 * GAS をデプロイし直してURLが変わったら、ここだけ書き換えてください。
 */
window.APP_CONFIG = {
  // GAS ウェブアプリのURL（…/exec で終わるもの）
  GAS_URL: 'https://script.google.com/macros/s/AKfycbyC6YHYRwtdgtwCYcvQrFm8IHrM5EnZSI2p88dOzJefbVF4sYHWr-IkEChTfwFrLb6lNQ/exec',

  // 共有リンクに使う公開URL（末尾スラッシュあり）
  APP_URL: 'https://kenken6291.github.io/camp-shiori/',

  // Google Earth Studio で書き出した背景動画（ログイン画面）。不要なら空欄
  //   例: 'assets/earth-bg.mp4'（リポジトリの assets フォルダに置く）
  EARTH_BG_VIDEO : '',
  EARTH_BG_POSTER: '',

  // 読み上げの声（Gemini TTS の声の名前）
  DEFAULT_VOICE: 'Kore',
};
