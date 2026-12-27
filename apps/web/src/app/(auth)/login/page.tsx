import type { Metadata } from 'next';
import Link from 'next/link';
import { LoginForm } from '@/components/auth/login-form';
import { linkClass } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return (
    <>
      <h1 className="text-title">Sign in</h1>
      <p className="text-muted">
        New to DevConnect?{' '}
        <Link href="/register" className={`${linkClass} text-ink`}>
          Create an account
        </Link>
      </p>
      <LoginForm />
    </>
  );
}
