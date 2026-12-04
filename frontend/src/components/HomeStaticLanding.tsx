import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { FileSearch, Layers, LogIn, ShieldCheck } from 'lucide-react';

/**
 * The page a signed-out visitor lands on. It is the only surface someone sees without opening the docs, so it states
 * the product's category — a decision system, not a document store or a chat window — and what makes its output
 * dependable. Three properties and one pipeline, not a feature inventory: a list of modules tells a visitor which
 * buttons exist, not whether the answers can be trusted.
 */
export function HomeStaticLanding({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useTranslation('landing');

  const pillars = useMemo(
    () => [
      { icon: FileSearch, title: t('pillar1Title'), text: t('pillar1Text') },
      { icon: Layers, title: t('pillar2Title'), text: t('pillar2Text') },
      { icon: ShieldCheck, title: t('pillar3Title'), text: t('pillar3Text') },
    ],
    [t],
  );

  const steps = useMemo(
    () => [
      { name: t('step1Name'), text: t('step1Text') },
      { name: t('step2Name'), text: t('step2Text') },
      { name: t('step3Name'), text: t('step3Text') },
      { name: t('step4Name'), text: t('step4Text') },
      { name: t('step5Name'), text: t('step5Text') },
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
          <h2 className="home-section-title">{t('pillarsTitle')}</h2>
          <p className="home-section-desc">{t('pillarsDesc')}</p>
          <div className="home-cards">
            {pillars.map(({ icon: Icon, title, text }) => (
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
          <h2 className="home-section-title">{t('flowTitle')}</h2>
          <p className="home-section-desc">{t('flowDesc')}</p>
          <div className="home-func-grid home-func-grid--flow">
            {steps.map(({ name, text }) => (
              <div key={name} className="home-func-card">
                <div className="home-func-header">
                  <h3 className="home-func-title">{name}</h3>
                </div>
                <p className="home-card-text">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="home-section">
          <p className="home-section-desc">{t('alsoIncludes')}</p>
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
