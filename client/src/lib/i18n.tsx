/**
 * Localization: Arabic (RTL) is the default, English (LTR) is secondary.
 * Direction and lang attributes are applied to <html> so the whole document -
 * including native form controls and scrollbars - flips correctly.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Locale = 'ar' | 'en';

type Dictionary = Record<string, string>;

const ar: Dictionary = {
  'app.name': 'ROFI CINEMA AI',
  'app.tagline': 'استوديو سينمائي متكامل بالذكاء الاصطناعي',
  'nav.dashboard': 'لوحة التحكم',
  'nav.projects': 'المشاريع',
  'nav.studio': 'الاستوديو',
  'nav.characters': 'دليل الشخصيات',
  'nav.media': 'مكتبة الوسائط',
  'nav.credits': 'الرصيد والاستخدام',
  'nav.owner': 'مركز المالك',
  'nav.settings': 'الإعدادات',
  'nav.logout': 'تسجيل الخروج',
  'nav.login': 'تسجيل الدخول',
  'nav.register': 'إنشاء حساب',
  'common.loading': 'جارٍ التحميل…',
  'common.save': 'حفظ',
  'common.cancel': 'إلغاء',
  'common.create': 'إنشاء',
  'common.delete': 'حذف',
  'common.edit': 'تعديل',
  'common.close': 'إغلاق',
  'common.search': 'بحث',
  'common.none': 'لا يوجد',
  'common.yes': 'نعم',
  'common.no': 'لا',
  'common.retry': 'إعادة المحاولة',
  'common.error': 'حدث خطأ',
  'common.saved': 'تم الحفظ',
  'common.optional': 'اختياري',
  'common.name': 'الاسم',
  'common.status': 'الحالة',
  'common.created': 'تاريخ الإنشاء',
  'common.actions': 'إجراءات',
  'common.language': 'اللغة',
  'common.seconds': 'ثانية',
  'common.credits': 'رصيد',
  'common.refresh': 'تحديث',
  'auth.loginTitle': 'الدخول إلى ROFI CINEMA AI',
  'auth.registerTitle': 'إنشاء حساب جديد',
  'auth.email': 'البريد الإلكتروني',
  'auth.password': 'كلمة المرور',
  'auth.displayName': 'الاسم الظاهر',
  'auth.submitLogin': 'دخول',
  'auth.submitRegister': 'إنشاء الحساب',
  'auth.noAccount': 'ليس لديك حساب؟',
  'auth.haveAccount': 'لديك حساب بالفعل؟',
  'auth.signupDisabled': 'التسجيل مغلق حاليًا. تواصل مع المالك.',
  'dashboard.title': 'لوحة التحكم',
  'dashboard.welcome': 'مرحبًا',
  'dashboard.credits': 'الرصيد المتاح',
  'dashboard.projects': 'المشاريع',
  'dashboard.jobs': 'مهام التوليد',
  'dashboard.assets': 'الأصول',
  'dashboard.providers': 'حالة مزودي الخدمة',
  'dashboard.recentJobs': 'أحدث المهام',
  'dashboard.noJobs': 'لا توجد مهام بعد.',
  'dashboard.platform': 'حالة المنصة',
  'dashboard.videoPolicy': 'سياسة مدد الفيديو',
  'projects.title': 'المشاريع',
  'projects.new': 'مشروع جديد',
  'projects.empty': 'لا توجد مشاريع بعد. أنشئ أول مشروع سينمائي.',
  'projects.kind': 'النوع',
  'projects.adCategory': 'فئة الإعلان',
  'projects.aspectRatio': 'نسبة العرض',
  'projects.targetDuration': 'المدة المستهدفة',
  'projects.language': 'لغة العمل',
  'projects.description': 'الوصف',
  'projects.episodes': 'الحلقات',
  'projects.scenes': 'المشاهد',
  'projects.shots': 'اللقطات',
  'projects.storyboards': 'لوحات القصة',
  'projects.deleteConfirm': 'سيتم حذف المشروع. هل أنت متأكد؟',
  'project.overview': 'نظرة عامة',
  'project.structure': 'البنية الإنتاجية',
  'project.characters': 'الشخصيات',
  'project.generation': 'التوليد',
  'project.assets': 'الأصول',
  'episode.new': 'حلقة جديدة',
  'episode.number': 'رقم الحلقة',
  'scene.new': 'مشهد جديد',
  'scene.number': 'رقم المشهد',
  'shot.new': 'لقطة جديدة',
  'shot.number': 'رقم اللقطة',
  'shot.duration': 'المدة',
  'shot.camera': 'زاوية الكاميرا',
  'shot.movement': 'حركة الكاميرا',
  'shot.dialogue': 'الحوار',
  'storyboard.save': 'حفظ لوحة القصة',
  'characters.title': 'دليل الشخصيات',
  'characters.new': 'شخصية جديدة',
  'characters.empty': 'لا توجد شخصيات. الشخصيات تحفظ الهوية البصرية والاستمرارية.',
  'characters.identity': 'الهوية',
  'characters.appearance': 'المظهر',
  'characters.wardrobe': 'الملابس',
  'characters.voice': 'الصوت',
  'characters.personality': 'الشخصية',
  'characters.continuity': 'ملاحظات الاستمرارية',
  'characters.referencePrompt': 'وصف المرجع',
  'characters.locked': 'مقفلة',
  'characters.references': 'المراجع البصرية',
  'studio.title': 'الاستوديو',
  'studio.video': 'فيديو',
  'studio.image': 'صورة',
  'studio.audio': 'صوت',
  'studio.text': 'نص',
  'studio.provider': 'المزود',
  'studio.model': 'الموديل',
  'studio.duration': 'المدة',
  'studio.prompt': 'الوصف / الأمر',
  'studio.submit': 'إرسال مهمة التوليد',
  'studio.notAvailable': 'غير متاح',
  'studio.notConfigured': 'غير مهيأ',
  'studio.notImplemented': 'غير منفذ بعد',
  'studio.noModels': 'لا يوجد موديل متاح لهذه الفئة.',
  'studio.shotPlan': 'خطة التقسيم إلى لقطات',
  'studio.shotPlanHint': 'المدد الطويلة تُقسَّم إلى لقطات منفصلة ثم تُجمَّع، ولا تُرسل كطلب واحد.',
  'studio.creditsReserved': 'يُحجز الرصيد عند الإرسال ويُسوّى بعد النجاح أو يُرد عند الفشل.',
  'media.title': 'مكتبة الوسائط',
  'media.upload': 'رفع ملف',
  'media.empty': 'لا توجد وسائط بعد.',
  'media.storageOff': 'التخزين الخارجي غير مهيأ، لذلك الرفع معطّل حاليًا.',
  'media.kind': 'النوع',
  'media.size': 'الحجم',
  'credits.title': 'الرصيد والاستخدام',
  'credits.balance': 'الرصيد',
  'credits.reserved': 'محجوز',
  'credits.ledger': 'سجل الحركات',
  'credits.plans': 'الخطط',
  'credits.usage': 'الاستخدام (30 يومًا)',
  'credits.empty': 'لا توجد حركات بعد.',
  'credits.monthly': 'رصيد شهري',
  'credits.price': 'السعر',
  'jobs.title': 'مهام التوليد',
  'jobs.empty': 'لا توجد مهام.',
  'jobs.cancel': 'إلغاء المهمة',
  'jobs.cost': 'التكلفة',
  'jobs.error': 'الخطأ',
  'owner.title': 'مركز المالك',
  'owner.overview': 'نظرة عامة',
  'owner.users': 'المستخدمون',
  'owner.providers': 'المزودون',
  'owner.models': 'الموديلات',
  'owner.settings': 'إعدادات المنصة',
  'owner.jobs': 'كل المهام',
  'owner.audit': 'سجل التدقيق',
  'owner.plans': 'الخطط',
  'owner.role': 'الدور',
  'owner.grant': 'منح رصيد',
  'owner.amount': 'المقدار',
  'owner.creditCost': 'تكلفة الرصيد',
  'owner.enabled': 'مفعّل',
  'owner.disabled': 'معطّل',
  'owner.action': 'الإجراء',
  'owner.actor': 'المنفذ',
  'owner.entity': 'الكيان',
  'owner.when': 'الوقت',
  'owner.settingsHint': 'كل القيم تُحفظ في قاعدة البيانات وتُطبَّق فورًا على المنصة.',
  'settings.title': 'الإعدادات',
  'settings.profile': 'الملف الشخصي',
  'settings.locale': 'اللغة المفضلة',
  'settings.country': 'البلد',
  'settings.bio': 'نبذة',
  'settings.changePassword': 'تغيير كلمة المرور',
  'settings.currentPassword': 'كلمة المرور الحالية',
  'settings.newPassword': 'كلمة المرور الجديدة',
  'settings.sessions': 'الجلسات',
  'settings.revoke': 'إنهاء',
  'status.available': 'متاح',
  'status.not_configured': 'غير مهيأ',
  'status.not_implemented': 'غير منفذ',
  'status.disabled': 'معطّل',
  'error.forbidden': 'لا تملك صلاحية لهذا الإجراء.',
  'error.unauthorized': 'يجب تسجيل الدخول.',
};

const en: Dictionary = {
  'app.name': 'ROFI CINEMA AI',
  'app.tagline': 'A complete AI cinema studio',
  'nav.dashboard': 'Dashboard',
  'nav.projects': 'Projects',
  'nav.studio': 'Studio',
  'nav.characters': 'Character Bible',
  'nav.media': 'Media Library',
  'nav.credits': 'Credits & Usage',
  'nav.owner': 'Owner Center',
  'nav.settings': 'Settings',
  'nav.logout': 'Sign out',
  'nav.login': 'Sign in',
  'nav.register': 'Create account',
  'common.loading': 'Loading…',
  'common.save': 'Save',
  'common.cancel': 'Cancel',
  'common.create': 'Create',
  'common.delete': 'Delete',
  'common.edit': 'Edit',
  'common.close': 'Close',
  'common.search': 'Search',
  'common.none': 'None',
  'common.yes': 'Yes',
  'common.no': 'No',
  'common.retry': 'Retry',
  'common.error': 'Something went wrong',
  'common.saved': 'Saved',
  'common.optional': 'optional',
  'common.name': 'Name',
  'common.status': 'Status',
  'common.created': 'Created',
  'common.actions': 'Actions',
  'common.language': 'Language',
  'common.seconds': 'seconds',
  'common.credits': 'credits',
  'common.refresh': 'Refresh',
  'auth.loginTitle': 'Sign in to ROFI CINEMA AI',
  'auth.registerTitle': 'Create your account',
  'auth.email': 'Email',
  'auth.password': 'Password',
  'auth.displayName': 'Display name',
  'auth.submitLogin': 'Sign in',
  'auth.submitRegister': 'Create account',
  'auth.noAccount': 'No account yet?',
  'auth.haveAccount': 'Already have an account?',
  'auth.signupDisabled': 'Sign-up is currently closed. Contact the owner.',
  'dashboard.title': 'Dashboard',
  'dashboard.welcome': 'Welcome',
  'dashboard.credits': 'Available credits',
  'dashboard.projects': 'Projects',
  'dashboard.jobs': 'Generation jobs',
  'dashboard.assets': 'Assets',
  'dashboard.providers': 'Provider status',
  'dashboard.recentJobs': 'Recent jobs',
  'dashboard.noJobs': 'No jobs yet.',
  'dashboard.platform': 'Platform status',
  'dashboard.videoPolicy': 'Video duration policy',
  'projects.title': 'Projects',
  'projects.new': 'New project',
  'projects.empty': 'No projects yet. Create your first production.',
  'projects.kind': 'Kind',
  'projects.adCategory': 'Ad category',
  'projects.aspectRatio': 'Aspect ratio',
  'projects.targetDuration': 'Target duration',
  'projects.language': 'Production language',
  'projects.description': 'Description',
  'projects.episodes': 'Episodes',
  'projects.scenes': 'Scenes',
  'projects.shots': 'Shots',
  'projects.storyboards': 'Storyboards',
  'projects.deleteConfirm': 'This deletes the project. Continue?',
  'project.overview': 'Overview',
  'project.structure': 'Production structure',
  'project.characters': 'Characters',
  'project.generation': 'Generation',
  'project.assets': 'Assets',
  'episode.new': 'New episode',
  'episode.number': 'Episode number',
  'scene.new': 'New scene',
  'scene.number': 'Scene number',
  'shot.new': 'New shot',
  'shot.number': 'Shot number',
  'shot.duration': 'Duration',
  'shot.camera': 'Camera angle',
  'shot.movement': 'Camera movement',
  'shot.dialogue': 'Dialogue',
  'storyboard.save': 'Save storyboard',
  'characters.title': 'Character Bible',
  'characters.new': 'New character',
  'characters.empty': 'No characters yet. Characters preserve identity and continuity.',
  'characters.identity': 'Identity',
  'characters.appearance': 'Appearance',
  'characters.wardrobe': 'Wardrobe',
  'characters.voice': 'Voice',
  'characters.personality': 'Personality',
  'characters.continuity': 'Continuity notes',
  'characters.referencePrompt': 'Reference prompt',
  'characters.locked': 'Locked',
  'characters.references': 'Visual references',
  'studio.title': 'Studio',
  'studio.video': 'Video',
  'studio.image': 'Image',
  'studio.audio': 'Audio',
  'studio.text': 'Text',
  'studio.provider': 'Provider',
  'studio.model': 'Model',
  'studio.duration': 'Duration',
  'studio.prompt': 'Prompt / brief',
  'studio.submit': 'Queue generation job',
  'studio.notAvailable': 'Unavailable',
  'studio.notConfigured': 'Not configured',
  'studio.notImplemented': 'Not implemented yet',
  'studio.noModels': 'No model is available for this capability.',
  'studio.shotPlan': 'Shot decomposition plan',
  'studio.shotPlanHint': 'Long durations are split into per-shot generations and assembled — never one giant request.',
  'studio.creditsReserved': 'Credits are reserved on submit, settled on success and refunded on failure.',
  'media.title': 'Media Library',
  'media.upload': 'Upload file',
  'media.empty': 'No media yet.',
  'media.storageOff': 'External storage is not configured, so uploads are disabled.',
  'media.kind': 'Kind',
  'media.size': 'Size',
  'credits.title': 'Credits & Usage',
  'credits.balance': 'Balance',
  'credits.reserved': 'Reserved',
  'credits.ledger': 'Ledger',
  'credits.plans': 'Plans',
  'credits.usage': 'Usage (30 days)',
  'credits.empty': 'No ledger entries yet.',
  'credits.monthly': 'Monthly credits',
  'credits.price': 'Price',
  'jobs.title': 'Generation jobs',
  'jobs.empty': 'No jobs yet.',
  'jobs.cancel': 'Cancel job',
  'jobs.cost': 'Cost',
  'jobs.error': 'Error',
  'owner.title': 'Owner Center',
  'owner.overview': 'Overview',
  'owner.users': 'Users',
  'owner.providers': 'Providers',
  'owner.models': 'Models',
  'owner.settings': 'Platform settings',
  'owner.jobs': 'All jobs',
  'owner.audit': 'Audit log',
  'owner.plans': 'Plans',
  'owner.role': 'Role',
  'owner.grant': 'Grant credits',
  'owner.amount': 'Amount',
  'owner.creditCost': 'Credit cost',
  'owner.enabled': 'Enabled',
  'owner.disabled': 'Disabled',
  'owner.action': 'Action',
  'owner.actor': 'Actor',
  'owner.entity': 'Entity',
  'owner.when': 'When',
  'owner.settingsHint': 'Values are stored in the database and applied immediately.',
  'settings.title': 'Settings',
  'settings.profile': 'Profile',
  'settings.locale': 'Preferred language',
  'settings.country': 'Country',
  'settings.bio': 'Bio',
  'settings.changePassword': 'Change password',
  'settings.currentPassword': 'Current password',
  'settings.newPassword': 'New password',
  'settings.sessions': 'Sessions',
  'settings.revoke': 'Revoke',
  'status.available': 'Available',
  'status.not_configured': 'Not configured',
  'status.not_implemented': 'Not implemented',
  'status.disabled': 'Disabled',
  'error.forbidden': 'You do not have permission for that.',
  'error.unauthorized': 'Please sign in.',
};

const dictionaries: Record<Locale, Dictionary> = { ar, en };

interface I18nValue {
  locale: Locale;
  dir: 'rtl' | 'ltr';
  setLocale: (locale: Locale) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

const STORAGE_KEY = 'rofi.locale';

function readInitialLocale(): Locale {
  const stored = typeof window === 'undefined' ? null : window.localStorage.getItem(STORAGE_KEY);
  return stored === 'en' || stored === 'ar' ? stored : 'ar';
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readInitialLocale);

  useEffect(() => {
    const dir = locale === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
    window.localStorage.setItem(STORAGE_KEY, locale);
  }, [locale]);

  const setLocale = useCallback((next: Locale) => setLocaleState(next), []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      const template = dictionaries[locale][key] ?? dictionaries.en[key] ?? key;
      if (!vars) return template;
      return Object.entries(vars).reduce(
        (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
        template,
      );
    },
    [locale],
  );

  const value = useMemo<I18nValue>(
    () => ({ locale, dir: locale === 'ar' ? 'rtl' : 'ltr', setLocale, t }),
    [locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const context = useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used inside I18nProvider');
  return context;
}

/** Format a date according to the active locale. */
export function useDateFormatter(): (value: string | Date | null | undefined) => string {
  const { locale } = useI18n();
  return (value) => {
    if (!value) return '—';
    const date = typeof value === 'string' ? new Date(value) : value;
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat(locale === 'ar' ? 'ar' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  };
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${units[unit]}`;
}
