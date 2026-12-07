'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Building2, Mail, Phone, Clock, DollarSign, CheckCircle, Trash2 } from 'lucide-react';
import { useClient, useUpdateClient, useDeleteClient } from '@/lib/hooks/use-clients';
import { useAuth } from '@/lib/hooks/use-auth';
import { useTerminology } from '@/lib/hooks/use-terminology';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Modal, ModalContent, ModalHeader, ModalTitle, ModalBody } from '@/components/ui/modal';
import { Spinner } from '@/components/ui/spinner';
import { EmptyState } from '@/components/ui/empty-state';
import {
  InlineText,
  InlineTextarea,
  InlineSelect,
  ClientSelect,
} from '@/components/ui/inline-edit';
import { DriveFolderField } from '@/components/domain/clients/drive-folder-field';
import { ViewAsPortalButton } from '@/components/domain/clients/view-as-portal-button';
import { ClientActivityTab } from '@/components/domain/clients/client-activity-tab';
import { ClientSitesTab } from '@/components/domain/clients/client-sites-tab';
import { ClientRetainerTab } from '@/components/domain/clients/client-retainer-tab';
import { ClientContactsTab } from '@/components/domain/clients/client-contacts-tab';
import { BrandTab } from '@/components/domain/brand/brand-tab';
import { MeetingList } from '@/components/domain/meetings/MeetingList';
import { ImageSwap } from '@/components/domain/image-swap';
import { TierInlineSelect } from '@/components/domain/priority/tier-selects';
import type { UpdateClientInput, ClientType, ClientStatus, RetainerUsageMode } from '@/types/entities';

interface Props {
  params: Promise<{ id: string }>;
}

const CLIENT_TYPE_OPTIONS = [
  { value: 'direct', label: 'Direct' },
  { value: 'agency_partner', label: 'Agency Partner' },
  { value: 'sub_client', label: 'Sub-Client' },
];

const CLIENT_STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'delinquent', label: 'Delinquent' },
];

type TabType = 'details' | 'sites' | 'contacts' | 'brand' | 'meetings' | 'activity' | 'retainer';

export default function ClientDetailPage({ params }: Props) {
  const { id } = use(params);
  const router = useRouter();
  const { t } = useTerminology();
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<TabType>('details');
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const { data: client, isLoading, error } = useClient(id);
  const updateClient = useUpdateClient();
  const deleteClient = useDeleteClient();

  const isAdmin = user?.role === 'admin';

  const handleUpdate = async (updates: UpdateClientInput) => {
    if (!client) return;
    try {
      await updateClient.mutateAsync({ id: client.id, data: updates });
    } catch (err) {
      console.error('Failed to update client:', err);
    }
  };

  const handleDelete = async () => {
    if (!client) return;
    try {
      await deleteClient.mutateAsync(client.id);
      router.push('/clients');
    } catch (err) {
      console.error('Failed to delete client:', err);
    }
  };

  if (isLoading) {
    return (
      <div className="flex justify-center items-center min-h-[25rem]">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !client) {
    return (
      <div className="p-6">
        <Card>
          <CardContent className="py-8">
            <EmptyState
              icon={<Building2 className="h-12 w-12" />}
              title={`${t('client')} not found`}
              description="The requested client could not be found."
              action={
                <Link href="/clients">
                  <Button>Back to {t('clients')}</Button>
                </Link>
              }
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link href="/clients">
          <Button variant="ghost" size="sm">
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back
          </Button>
        </Link>
      </div>

      <div className="flex items-start justify-between">
        <div className="flex items-start gap-3">
          <ImageSwap
            type="clients"
            id={client.id}
            name={client.name}
            image={client.image}
            hasLogo={!!client.logo_url}
            currentIcon={client.icon ?? null}
          />
        <div>
          <h1 className="text-2xl font-semibold text-text-main flex items-center gap-3">
            <InlineText
              value={client.name}
              onChange={(name) => name && handleUpdate({ name })}
              className="text-2xl font-semibold"
            />
          </h1>
          <div className="flex items-center gap-2 mt-2">
            <InlineSelect
              value={client.status}
              options={CLIENT_STATUS_OPTIONS}
              onChange={(value) => handleUpdate({ status: value as ClientStatus })}
              allowClear={false}
              renderValue={(val, label) => (
                <Badge
                  variant={
                    val === 'active'
                      ? 'success'
                      : val === 'delinquent'
                      ? 'warning'
                      : 'default'
                  }
                >
                  {label}
                </Badge>
              )}
            />
            <InlineSelect
              value={client.type}
              options={CLIENT_TYPE_OPTIONS}
              onChange={(value) => handleUpdate({ type: value as ClientType })}
              allowClear={false}
              className="text-text-sub"
            />
            <TierInlineSelect
              tier={client.tier}
              reviewed={client.tier_reviewed}
              onChange={(tier) => handleUpdate({ tier })}
            />
          </div>
        </div>
        </div>
        {isAdmin && (
          <div className="flex items-start gap-3">
            <ViewAsPortalButton clientId={client.id} clientName={client.name} />
            <Button variant="destructive" size="sm" onClick={() => setIsDeleteOpen(true)}>
              <Trash2 className="h-4 w-4 mr-2" />
              Delete
            </Button>
          </div>
        )}
      </div>

      {/* Tab Navigation */}
      <div className="border-b border-border">
        <nav className="flex gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('details')}
            className={`pb-3 px-1 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'details'
                ? 'border-primary text-primary'
                : 'border-transparent text-text-sub hover:text-text-main'
            }`}
          >
            Details
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('sites')}
            className={`pb-3 px-1 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'sites'
                ? 'border-primary text-primary'
                : 'border-transparent text-text-sub hover:text-text-main'
            }`}
          >
            {t('sites')}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('contacts')}
            className={`pb-3 px-1 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'contacts'
                ? 'border-primary text-primary'
                : 'border-transparent text-text-sub hover:text-text-main'
            }`}
          >
            Contacts
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('brand')}
            className={`pb-3 px-1 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'brand'
                ? 'border-primary text-primary'
                : 'border-transparent text-text-sub hover:text-text-main'
            }`}
          >
            Brand
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('meetings')}
            className={`pb-3 px-1 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'meetings'
                ? 'border-primary text-primary'
                : 'border-transparent text-text-sub hover:text-text-main'
            }`}
          >
            Meetings
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('activity')}
            className={`pb-3 px-1 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'activity'
                ? 'border-primary text-primary'
                : 'border-transparent text-text-sub hover:text-text-main'
            }`}
          >
            Activity
          </button>
          {client.retainer_hours && Number(client.retainer_hours) > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('retainer')}
              className={`pb-3 px-1 text-sm font-medium border-b-2 transition-colors ${
                activeTab === 'retainer'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-text-sub hover:text-text-main'
              }`}
            >
              Retainer
            </button>
          )}
        </nav>
      </div>

      {/* Tab Content */}
      {activeTab === 'details' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Contact Info */}
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Contact Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-text-sub block mb-1">Primary Contact</label>
                  <div className="flex items-center gap-3">
                    <Building2 className="h-4 w-4 text-text-sub" />
                    <InlineText
                      value={client.primary_contact}
                      onChange={(primary_contact) => handleUpdate({ primary_contact })}
                      placeholder="Add contact name..."
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-medium text-text-sub block mb-1">Email</label>
                  <div className="flex items-center gap-3">
                    <Mail className="h-4 w-4 text-text-sub" />
                    <InlineText
                      value={client.email}
                      onChange={(email) => handleUpdate({ email })}
                      placeholder="Add email..."
                      type="email"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-medium text-text-sub block mb-1">Phone</label>
                  <div className="flex items-center gap-3">
                    <Phone className="h-4 w-4 text-text-sub" />
                    <InlineText
                      value={client.phone}
                      onChange={(phone) => handleUpdate({ phone })}
                      placeholder="Add phone..."
                      type="tel"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Retainer Info */}
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Billing</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-text-sub block mb-1">Retainer Hours</label>
                  <div className="flex items-center gap-3">
                    <Clock className="h-4 w-4 text-text-sub" />
                    <InlineText
                      value={client.retainer_hours ? String(client.retainer_hours) : null}
                      onChange={(value) => handleUpdate({ retainer_hours: value ? Number(value) : undefined })}
                      placeholder="No retainer"
                      type="number"
                    />
                    {client.retainer_hours && (
                      <span className="text-sm text-text-sub">hrs/mo</span>
                    )}
                  </div>
                </div>
                <div>
                  <label className="text-xs font-medium text-text-sub block mb-1">Hourly Rate</label>
                  <div className="flex items-center gap-3">
                    <DollarSign className="h-4 w-4 text-text-sub" />
                    <InlineText
                      value={client.hourly_rate ? String(client.hourly_rate) : null}
                      onChange={(value) => handleUpdate({ hourly_rate: value ? Number(value) : undefined })}
                      placeholder="Not set"
                      type="number"
                    />
                    {client.hourly_rate && (
                      <span className="text-sm text-text-sub">/hr</span>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Parent Agency (only for sub_client type) */}
          {client.type === 'sub_client' && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Parent Agency</CardTitle>
              </CardHeader>
              <CardContent>
                <ClientSelect
                  value={client.parent_agency_id}
                  onChange={(parent_agency_id) => handleUpdate({ parent_agency_id: parent_agency_id || undefined })}
                  placeholder="Select parent agency..."
                  excludeId={client.id}
                  filterType="agency_partner"
                />
                {client.parent_agency && (
                  <div className="text-sm text-text-sub mt-2">
                    <Link href={`/clients/${client.parent_agency.id}`} className="text-primary hover:underline">
                      View {client.parent_agency.name}
                    </Link>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Client Drive folder (admin only, D11) */}
          {isAdmin && <DriveFolderField kind="clients" id={client.id} label="Client Drive folder" />}

          {/* Notes */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Notes</CardTitle>
            </CardHeader>
            <CardContent>
              <InlineTextarea
                value={client.notes}
                onChange={(notes) => handleUpdate({ notes })}
                placeholder="Click to add notes..."
                rows={4}
              />
            </CardContent>
          </Card>
        </div>
      ) : activeTab === 'sites' ? (
        <ClientSitesTab clientId={id} subClients={client.sub_clients} />
      ) : activeTab === 'contacts' ? (
        <ClientContactsTab clientId={id} />
      ) : activeTab === 'brand' ? (
        <BrandTab ownerType="client" ownerId={id} />
      ) : activeTab === 'meetings' ? (
        <MeetingList clientId={id} />
      ) : activeTab === 'activity' ? (
        <ClientActivityTab clientId={id} />
      ) : activeTab === 'retainer' && client.retainer_hours ? (
        <ClientRetainerTab
          clientId={id}
          retainerHours={Number(client.retainer_hours)}
          usageMode={client.retainer_usage_mode}
          onUsageModeChange={(mode: RetainerUsageMode) => {
            updateClient.mutate({ id, data: { retainer_usage_mode: mode } });
          }}
        />
      ) : null}

      {/* Saving indicator */}
      {updateClient.isPending && (
        <div className="fixed bottom-4 right-4 bg-surface border border-border rounded-lg shadow-lg px-4 py-2 flex items-center gap-2">
          <Spinner size="sm" />
          <span className="text-sm text-text-sub">Saving...</span>
        </div>
      )}

      {/* Save success indicator */}
      {updateClient.isSuccess && !updateClient.isPending && (
        <div className="fixed bottom-4 right-4 bg-green-500/10 border border-green-500/20 rounded-lg shadow-lg px-4 py-2 flex items-center gap-2 animate-pulse">
          <CheckCircle className="h-4 w-4 text-green-500" />
          <span className="text-sm text-green-600">Saved</span>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <Modal open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <ModalContent size="sm">
          <ModalHeader>
            <ModalTitle>Delete {t('client')}</ModalTitle>
          </ModalHeader>
          <ModalBody>
            <p className="text-text-sub">
              Are you sure you want to delete <strong>{client.name}</strong>? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-3 mt-4">
              <Button variant="ghost" onClick={() => setIsDeleteOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleDelete}
                disabled={deleteClient.isPending}
              >
                {deleteClient.isPending ? 'Deleting...' : 'Delete'}
              </Button>
            </div>
          </ModalBody>
        </ModalContent>
      </Modal>
    </div>
  );
}
