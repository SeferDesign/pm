import AccountTabs from '../../../components/AccountTabs.js';

export default function AccountLayout({ children }) {
  return (
    <section className="account-layout grid gap-6">
      <div className="page-heading">
        <div>
          <h1>Account</h1>
          <p className="page-description">Manage sign-in, security and how pm looks.</p>
        </div>
      </div>
      <AccountTabs>{children}</AccountTabs>
    </section>
  );
}
