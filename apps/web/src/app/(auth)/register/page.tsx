import type { Metadata } from 'next';
import Link from 'next/link';
import { RegisterForm } from '@/components/auth/register-form';
import { linkClass } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Create an account' };

export default function RegisterPage() {
  return (
    <>
      <h1 className="text-title">Create your account</h1>
      <p className="text-muted">
        Already have one?{' '}
        <Link href="/login" className={`${linkClass} text-ink`}>
          Sign in
        </Link>
      </p>
      <RegisterForm />
    </>
  );
}
