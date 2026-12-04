import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AppWindow, Bot, Database, FileStack, GitBranch, LogIn, MessageSquare, Network } from 'lucide-react';

/**
 * The page a signed-out visitor lands on. It states the product's category — the foundation for an AI-ready
 * enterprise — and names the four layers that make it up. The trust line at the end carries the substance behind
 * the claim: three properties, none of them something the model gives you.
 */
export function HomeStaticLanding({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useTranslation('landing');

  const apps = useMemo(
    () => [
      { icon: MessageSquare, title: t('app1Title'), text: t('app1Text') },
      { icon: Bot, title: t('app2Title'), text: t('app2Text') },
      { icon: AppWindow, title: t('app3Title'), text: t('app3Text') },
    ],
    [t],
  );

  const foundations = useMemo(
    () => [
      { icon: FileStack, title: t('found1Title'), text: t('found1Text') },
      { icon: Database, title: t('found2Title'), text: t('found2Text') },
      { icon: Network, title: t('found3Title'), text: t('found3Text') },
      { icon: GitBranch, title: t('found4Title'), text: t('found4Text') },
    ],
    [t],
  );

  return (
    <div>
      <div className="home-landing">
        <section className="home-hero">
          <p className="home-hero-eyebrow">{t('heroEyebrow')}</p>
          <h1 className="home-hero-title">{t('heroTitle')}</h1>
          <p className="home-hero-subtitle">{t('heroSubtitle')}</p>
        </section>

        <section className="home-section">
          <h2 className="home-section-title">{t('foundationsTitle')}</h2>
          <p className="home-section-desc">{t('foundationsDesc')}</p>
          <div className="home-cards">
            {foundations.map(({ icon: Icon, title, text }) => (
              <div key={title} className="home-card home-card-benefit">
                <div className="home-card-icon">
                  <Icon size={24} strokeWidth={1.75} />
                </div>
                <h3 className="home-card-title">{title}</h3>
                <p className="home-card-text">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="home-section">
          <h2 className="home-section-title">{t('appsTitle')}</h2>
          <p className="home-section-desc">{t('appsDesc')}</p>
          <div className="home-cards">
            {apps.map(({ icon: Icon, title, text }) => (
              <div key={title} className="home-card home-card-benefit">
                <div className="home-card-icon">
                  <Icon size={24} strokeWidth={1.75} />
                </div>
                <h3 className="home-card-title">{title}</h3>
                <p className="home-card-text">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="home-trust">
          <p>{t('trustLine')}</p>
        </section>

        <section className="home-cta">
          <p>{t('ctaReady')}</p>
          <p className="home-cta-hint">{t('ctaHint')}</p>
          <button type="button" className="btn btn-primary home-static-landing-signin" onClick={onSignIn}>
            <LogIn size={18} />
            <span>{t('signIn')}</span>
          </button>
        </section>
      </div>
    </div>
  );
}
