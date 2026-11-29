import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "Privacy Policy for Media Grabber - HD Video, Audio & Asset Downloader by Bimex.",
  alternates: {
    canonical: "https://usemediagrabber.vercel.app/privacy",
  },
};

const ArrowLeftIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="19" y1="12" x2="5" y2="12"></line>
    <polyline points="12 19 5 12 12 5"></polyline>
  </svg>
);

const ShieldIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
  </svg>
);

export default function PrivacyPage() {
  return (
    <div className="app-layout" data-theme="dark">
      <main className="main-content fade-in">
        <header className="page-header card">
          <Link href="/" className="secondary-btn back-btn">
            <ArrowLeftIcon /> Back to Grabber
          </Link>
          <div className="legal-title-group">
            <div className="legal-icon">
              <ShieldIcon />
            </div>
            <div>
              <h1 className="legal-title">Privacy Policy</h1>
              <p className="legal-subtitle">
                Media Grabber - HD Video, Audio &amp; Asset Downloader (Bimex) • Updated November 2026
              </p>
            </div>
          </div>
        </header>

        <article className="card legal-content">
          <section className="legal-section">
            <h2>1. Privacy-First Commitment</h2>
            <p>
              Media Grabber - HD Video, Audio &amp; Asset Downloader (published by <strong>Bimex</strong>) is built with a{" "}
              <strong>Privacy-First</strong> design. We do not require account registration, do not sell user data, and do not
              collect sensitive personal information such as your name, address, or contacts unless you voluntarily provide an
              email address during an optional support contribution.
            </p>
          </section>

          <section className="legal-section">
            <h2>2. Local Execution &amp; Media Processing</h2>
            <p>
              In the Windows Desktop application, URL inspection, media extraction, and downloads run directly on your device
              and are saved straight into your local Downloads folder. In the web application at{" "}
              <a href="https://usemediagrabber.vercel.app/">https://usemediagrabber.vercel.app/</a>, submitted URLs are processed
              transiently in memory only to resolve downloadable media links and are not stored as personal user profiles.
            </p>
          </section>

          <section className="legal-section">
            <h2>3. Anonymous Usage Diagnostics</h2>
            <p>
              To maintain service reliability and measure aggregate app performance, the application may record anonymous,
              non-personally-identifiable session identifiers and aggregate download counts (such as asset type and platform
              category) via Google Firebase. No browsing history, passwords, or private files are collected.
            </p>
          </section>

          <section className="legal-section">
            <h2>4. Optional Browser Cookies</h2>
            <p>
              If you optionally choose to enable the <em>Browser Cookies</em> setting in the desktop app to access content
              permitted by your own logged-in browser session, those cookies are read strictly locally on your machine by the
              bundled media tool and are never uploaded to Bimex servers or shared with third parties.
            </p>
          </section>

          <section className="legal-section">
            <h2>5. Optional Support Contributions</h2>
            <p>
              Voluntary support payments are processed securely by our third-party payment processor (Flutterwave). Media Grabber
              never accesses or stores your credit card or banking credentials.
            </p>
          </section>

          <section className="legal-section">
            <h2>6. Local Storage &amp; User Control</h2>
            <p>
              Your recent download history and display preferences (such as dark/light theme) are stored locally via{" "}
              <code>localStorage</code> on your device. You can erase your local history at any time using the in-app
              &ldquo;Clear All&rdquo; button or by uninstalling the application.
            </p>
          </section>

          <section className="legal-section">
            <h2>7. Contact Information</h2>
            <p>
              If you have any questions or privacy requests regarding Media Grabber, please contact the publisher (Bimex) at{" "}
              <a href="mailto:belloimam431@gmail.com">belloimam431@gmail.com</a>.
            </p>
          </section>

          <footer className="legal-footer">
            <p>
              Published by{" "}
              <a
                href="https://bimex-group.vercel.app/"
                target="_blank"
                rel="noopener noreferrer"
                className="bimex-link"
              >
                Bimex Group
              </a>{" "}
              • © 2026 Universal Media Grabber
            </p>
          </footer>
        </article>
      </main>
    </div>
  );
}
