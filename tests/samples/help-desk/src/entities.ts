import { Column, CreateDateColumn, Entity, Index, ManyToOne, OneToMany, PrimaryGeneratedColumn, type Relation } from 'typeorm';

export enum Status { Open = 'open', Waiting = 'waiting', Closed = 'closed' }

@Entity()
export class Agent {
  @PrimaryGeneratedColumn() id: number;
  @Column({ unique: true }) name: string;
  @OneToMany(() => Ticket, (t) => t.agent) tickets: Relation<Ticket>[];
}

@Entity()
export class Ticket {
  @PrimaryGeneratedColumn() id: number;
  @Column() subject: string;
  @Index() @Column({ type: 'simple-enum', enum: Status, default: Status.Open }) status: Status;
  @Column('simple-json') tags: string[];
  @ManyToOne(() => Agent, (a) => a.tickets, { nullable: true, eager: true }) agent: Relation<Agent> | null;
  @CreateDateColumn() created: Date;
}
