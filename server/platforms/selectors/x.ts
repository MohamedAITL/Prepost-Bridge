// Selectors for X (x.com). Update here when X changes its web composer.
// Candidates are tried in order; put the most specific first.

export const X = {
  homeUrl: 'https://x.com/home',
  composeUrl: 'https://x.com/compose/post',

  session: {
    // X's 2026-11 redesign dropped almost every data-testid: the signed-in navigation links remain.
    loggedIn: ['nav a[href="/home"]', 'nav a[href="/notifications"]', '[role="dialog"] textarea', '[data-testid="SideNav_AccountSwitcher_Button"]'],
    loggedOut: ['a[href="/login"]', 'a[href="/i/flow/login"]', 'input[autocomplete="username"]', '[data-testid="loginButton"]'],
    loggedOutUrl: /x\.com\/(i\/flow\/(login|signup)|i\/jf\/onboarding|login|logout)|redirect_after_login=|twitter\.com\/(i\/flow\/)?login/,
    challenge: ['iframe[src*="arkoselabs"]', '#arkose_iframe'],
    challengeUrl: /\/account\/access|\/i\/flow\/(consent|verify)|captcha/,
  },

  /** Seen 2026-11: a plain <textarea> ("What's happening?") in the "Create post" dialog. */
  textbox: ['[role="dialog"] textarea', 'div[role="dialog"] div[role="textbox"][contenteditable="true"]', '[data-testid="tweetTextarea_0"]', 'textarea'],
  fileInput: ['[role="dialog"] input[type="file"]', 'input[data-testid="fileInput"]', 'input[type="file"][accept*="image"]'],
  /**
   * Previews of attached media. Seen 2026-11: a blob: image ("Aperçu de photo.jpg") or a video in the
   * dialog; the account picture is a normal web image, so it never counts.
   */
  attachmentMedia: '[role="dialog"] img[src^="blob:"], [role="dialog"] video, [data-testid="attachments"] img, [data-testid="attachments"] video',
  /**
   * Seen 2026-11: each preview carries a hidden native <progress> (no role attribute) labelled
   * "<file> : Téléchargement en cours" while uploading, then "<file> : Traitement du média" while X
   * processes it. It's removed when the media is ready.
   */
  uploadProgress: '[role="dialog"] progress, [data-testid="attachments"] [role="progressbar"]',
  /** Each preview carries a hidden "Retry for <file>" button that shows when its upload failed. */
  retryUpload: /^(retry|réessayer|إعادة المحاولة)/i,
  mediaErrors: [/could(n't| not) be uploaded/i, /some of your media failed/i, /n'a pas pu être (téléchargé|importé)/i, /تعذر تحميل/],

  /** Toasts after pressing Post that mean it was NOT sent. */
  postErrors: [/already said that|something went wrong/i, /vous l['’]avez déjà dit|un problème est survenu/i, /سبق أن قلت|حدث خطأ/],
  /** Final submission control. Pressed only with auto-publish on (PrepareContext.publishClick). */
  /** Seen 2026-11: a plain button labelled "Post" (no test id). "Schedule post" doesn't match. */
  postButtonName: /^(post|post all|poster|publier|tout poster|نشر|نشر الكل)$/i,
  forbidden: ['[data-testid="tweetButton"]', '[data-testid="tweetButtonInline"]', '[data-testid="scheduleOption"]'],
};
