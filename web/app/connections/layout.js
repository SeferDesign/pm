import ConnectionTabs from '../../components/ConnectionTabs.js';
import PageHeading from '../../components/PageHeading.js';

export default function ConnectionsLayout({ children }) {
  return (
    <>
      <PageHeading title="Connections" description="Where your tasks come from, and the accounts pm reads them with." />
      <ConnectionTabs />
      {children}
    </>
  );
}
