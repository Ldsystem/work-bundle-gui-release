import {FlaskConical} from 'lucide-react';
import {RepositoryOverviewSample} from '../components/repository/RepositoryOverviewSample.tsx';
import {RepositoryView} from '../components/repository/RepositoryView.tsx';
import {overviewSample, primaryDraft, releaseDraft, unavailableDraft, unknownRetiredDraft} from '../repository/fixtures.ts';

const variants={primary:primaryDraft,release:releaseDraft,unavailable:unavailableDraft,'unknown-retired':unknownRetiredDraft};

/**
 * Development-only stage-1 preview, mounted from `main.tsx` behind `import.meta.env.DEV`.
 * `#/preview/repository[?variant=release|unavailable|unknown-retired]`; the variant is read once at load.
 */
export default function RepositoryPreview(){
 const variant=new URLSearchParams(location.hash.split('?')[1]??'').get('variant') as keyof typeof variants|null;
 const draft=variants[variant??'primary']??primaryDraft;
 return <div className="application preview-application">
  <div className="app-backdrop" aria-hidden="true"/>
  <main id="main" className="main-content preview-main">
   <p className="preview-banner"><FlaskConical size={15} aria-hidden="true"/>Stage-1 static preview · fixture data · not part of production builds</p>
   <section className="preview-section" aria-labelledby="preview-overview-title">
    <h2 className="preview-label" id="preview-overview-title">Overview · proposed Source repositories metric</h2>
    <div className="preview-overview"><RepositoryOverviewSample rows={overviewSample}/></div>
   </section>
   <section className="preview-section" aria-labelledby="preview-repository-title">
    <h2 className="preview-label" id="preview-repository-title">Repository view · {variant??'primary'} fixture</h2>
    <RepositoryView draft={draft}/>
   </section>
  </main>
 </div>;
}
