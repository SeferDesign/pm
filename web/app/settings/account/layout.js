import AccountTabs from '../../../components/AccountTabs.js';

export default function AccountLayout({ children }) {
  return (
    <section className="account-layout grid gap-6">
      <div className="page-heading">
        <h1>Settings</h1>
      </div>
      <AccountTabs>{children}</AccountTabs>
    </section>
  );
}
