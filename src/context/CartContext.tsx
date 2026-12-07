'use client';
import { createContext, useContext, useState, ReactNode, useEffect, useCallback } from 'react';

export type CartItem = {
  id: string;
  serviceId?: string;
  name: string;
  price: string;
  basePrice?: number;
  duration: string;
  image: string;
  quantity: number;
  
  // Customizations
  selectedLength?: { name: string; price: number };
  selectedDesign?: { name: string; price: number };
  selectedExtras?: Array<{ name: string; price: number }>;
};

export type BookingDetails = {
  date: string | null;
  time: string | null;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  notes: string;
  instagram?: string;
  bookingRef?: string;
  photoUrl: string | null;
};

type CartContextType = {
  items: CartItem[];
  bookingDetails: BookingDetails;
  setBookingDetails: React.Dispatch<React.SetStateAction<BookingDetails>>;
  addItem: (item: CartItem, openSidebar?: boolean) => void;
  updateQuantity: (id: string, delta: number) => void;
  removeItem: (id: string) => void;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  clearCart: () => void;
  timeLeft: number;
  startTimer: () => void;
};

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [bookingDetails, setBookingDetails] = useState<BookingDetails>({
    date: null,
    time: null,
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    notes: '',
    photoUrl: null
  });
  const [isOpen, setIsOpen] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    const savedItems = localStorage.getItem('estar_cart');
    const savedDetails = localStorage.getItem('estar_booking_details');
    
    if (savedItems) {
      try { setItems(JSON.parse(savedItems)); } catch (e) {}
    }
    if (savedDetails) {
      try { setBookingDetails(JSON.parse(savedDetails)); } catch (e) {}
    }
    
    setIsLoaded(true);
  }, []);

  useEffect(() => {
    if (isLoaded) {
      localStorage.setItem('estar_cart', JSON.stringify(items));
      localStorage.setItem('estar_booking_details', JSON.stringify(bookingDetails));
    }
  }, [items, bookingDetails, isLoaded]);

  const addItem = (item: CartItem, openSidebar = true) => {
    setItems((prev) => {
      const exists = prev.find((i) => i.id === item.id);
      if (exists) {
        // If it exists, let's just increase quantity to match user expectation of "quantity increases"
        return prev.map(i => i.id === item.id ? { ...i, quantity: i.quantity + 1 } : i);
      }
      return [...prev, item];
    });
    // Ensure stale expired timer from a past visit doesn't wipe newly added items
    const savedExpiresAt = localStorage.getItem('estar_booking_expires_at');
    if (!savedExpiresAt || parseInt(savedExpiresAt, 10) <= Date.now()) {
      const newExpiresAt = Date.now() + 1500 * 1000;
      localStorage.setItem('estar_booking_expires_at', newExpiresAt.toString());
      setExpiresAt(newExpiresAt);
      setTimeLeft(1500);
    }
    if (openSidebar) setIsOpen(true);
  };

  const updateQuantity = (id: string, delta: number) => {
    setItems((prev) => {
      const existing = prev.find(i => i.id === id);
      if (!existing) return prev;
      
      const newQ = existing.quantity + delta;
      
      if (newQ <= 0) {
        return prev.filter(i => i.id !== id);
      }
      
      return prev.map(i => i.id === id ? { ...i, quantity: newQ } : i);
    });
  };

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter(i => i.id !== id));
  };

  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [timeLeft, setTimeLeft] = useState<number>(1500);

  useEffect(() => {
    const savedExpiresAt = localStorage.getItem('estar_booking_expires_at');
    if (savedExpiresAt) {
      const parsed = parseInt(savedExpiresAt, 10);
      if (parsed > Date.now()) {
        setExpiresAt(parsed);
        setTimeLeft(Math.max(1, Math.floor((parsed - Date.now()) / 1000)));
      } else {
        // Previous session expired long ago: clear expired timer without poisoning new sessions
        localStorage.removeItem('estar_booking_expires_at');
      }
    }
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
    setBookingDetails({
      date: null,
      time: null,
      firstName: '',
      lastName: '',
      email: '',
      phone: '',
      notes: '',
      photoUrl: null
    });
    setExpiresAt(null);
    localStorage.removeItem('estar_booking_expires_at');
  }, []);

  useEffect(() => {
    if (!expiresAt) return;
    const handleTick = () => {
      const now = Date.now();
      const diff = Math.floor((expiresAt - now) / 1000);
      if (diff <= 0) {
        // Never wipe cart or redirect if the client is actively in the payment/receipt upload modal
        if (localStorage.getItem('estar_payment_started') === 'true') {
          setTimeLeft(1);
          return true;
        }
        setTimeLeft(0);
        clearCart();
        return false;
      } else {
        setTimeLeft(diff);
        return true;
      }
    };

    if (!handleTick()) return;
    const interval = setInterval(() => {
      if (!handleTick()) {
        clearInterval(interval);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [expiresAt, clearCart]);

  const startTimer = useCallback(() => {
    const savedExpiresAt = localStorage.getItem('estar_booking_expires_at');
    const parsed = savedExpiresAt ? parseInt(savedExpiresAt, 10) : 0;
    if (!savedExpiresAt || isNaN(parsed) || parsed <= Date.now()) {
      const newExpiresAt = Date.now() + 1500 * 1000; // 25 minutes from now
      setExpiresAt(newExpiresAt);
      localStorage.setItem('estar_booking_expires_at', newExpiresAt.toString());
      setTimeLeft(1500);
    } else {
      setExpiresAt(parsed);
      setTimeLeft(Math.max(1, Math.floor((parsed - Date.now()) / 1000)));
    }
  }, []);

  return (
    <CartContext.Provider value={{ items, addItem, updateQuantity, removeItem, isOpen, setIsOpen, bookingDetails, setBookingDetails, clearCart, timeLeft, startTimer }}>
      {children}
    </CartContext.Provider>
  );
}

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) throw new Error('useCart must be used within CartProvider');
  return context;
};
